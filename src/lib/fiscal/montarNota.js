// montarNota.js — transforma um pedido do Shopify no JSON que o endpoint
// nota.fiscal.incluir do Tiny espera.
//
// Esta função é pura de propósito: entra um pedido, sai um objeto. Nenhuma
// chamada de rede, nenhum process.env além da natureza da operação. Assim dá
// para testar a transformação sozinha, com exemplos/pedido-exemplo.json.

import { cpfValido, dataBr, separarLogradouro, somenteDigitos, valorMonetario } from '../utils.js';
import { extrairCnpj, extrairDocumento } from './classificacao.js';
import { CAMPO_DESCONTO_TINY, comDesconto, descontoComMeiaNota, ehMeiaNota, montarDesconto } from './desconto.js';
import { ehAcessorio, markupDoItem, markupPadrao, valorComMarkup } from './markup.js';
import { FORMA_PIX, montarPagamento } from './pagamento.js';
import { TRANSPORTE_PADRAO, pesoDaNota, quantidadeDeVolumes } from './transporte.js';

/**
 * @param {object} pedidoShopify pedido já completo (com todos os lineItems)
 * @param {"atacado"|"franquia"} classificacao
 * @param {{ volumes?: string|number, peso?: string|number, pesoKg?: string|null, metodoPagamento?: string, desconto?: string|number, markup?: number|{ acessorio: number, vestuario: number }, transporte?: object }} [opcoes]
 *   `volumes`, `metodoPagamento` e `desconto` são os metafields
 *   `volume_pedido`, `metodo_pagamento` e `desconto` do Shopify, crus — quem
 *   lê os metafields é a rota do preview. `peso` é o metafield `custom.peso`
 *   (peso das caixas pesadas na expedição, tipo Weight), também cru; vazio = nota sem peso. `markup` troca o markup padrão da
 *   classificação — número, ou híbrido para a franquia que mistura acessório e
 *   vestuário (ver markup.js). `transporte` troca o bloco de transporte
 *   padrão (Correios) — é o da transportadora anexada ao cliente, lido pela
 *   rota do preview (ver transporteDaTransportadora em transporte.js).
 * @returns {{ payload: object, alertas: string[], markup: number|object, precosVarejo: number[], acessorios: boolean[], meiaNota: boolean, descontoPedido: number }}
 *   `precosVarejo` é o preço do Shopify de cada item e `acessorios` diz se ele
 *   é acessório, na mesma ordem de `itens` — ficam FORA do payload (o Tiny não
 *   conhece os campos) e servem para a tela recalcular os itens quando alguém
 *   troca o markup. `meiaNota` e `descontoPedido` (o desconto do Shopify, sem
 *   a metade) servem para a tela refazer o desconto da meia nota.
 */

/**
 * O checkout desta loja grava o endereço já separado em campos (rua, número,
 * complemento, bairro, cidade, UF) como customAttributes, com chaves em
 * inglês: `${prefixo}_street_name`, `_street_number`, `_street_complement`,
 * `_neighborhood`, `_city`, `_province` — confirmado direto em pedidos reais.
 * Isso é mais confiável que separar `address1` na unha, e é a única fonte de
 * bairro (o Shopify não tem esse campo estruturado; ver extrairBairro). Devolve null quando o
 * pedido não tem esses atributos (pedidos antigos, ou o outro lado do
 * endereço) — nesse caso quem chama cai para `separarLogradouro`.
 */
function enderecoDosAtributos(customAttributes, prefixo) {
  const mapa = Object.fromEntries((customAttributes ?? []).map((a) => [a.key, a.value ?? '']));
  const logradouro = mapa[`${prefixo}_street_name`];
  if (!logradouro) return null;
  return {
    logradouro,
    numero: mapa[`${prefixo}_street_number`] ?? '',
    complemento: mapa[`${prefixo}_street_complement`] ?? '',
    cidade: mapa[`${prefixo}_city`] ?? '',
    uf: mapa[`${prefixo}_province`] ?? '',
  };
}

export const BAIRRO_PADRAO = 'Centro';

// Origem da mercadoria (ICMS) de todo item: 1 — estrangeira, importação
// direta. Sem ela o Tiny assume 0 (nacional).
export const ORIGEM_MERCADORIA = '1';

/**
 * Bairro do cliente, lido dos customAttributes do checkout
 * (`billing_neighborhood` / `shipping_neighborhood`). O lado do endereço que
 * a nota usa vem primeiro, e o outro serve de reserva. O checkout grava o
 * texto "null" quando o cliente não preenche (aparece assim no
 * `_full_address`), então isso e o vazio contam como sem bairro. Sem bairro,
 * volta null e quem chama usa BAIRRO_PADRAO.
 */
function extrairBairro(customAttributes, prefixos) {
  const mapa = Object.fromEntries((customAttributes ?? []).map((a) => [a.key, a.value ?? '']));
  for (const prefixo of prefixos) {
    const valor = String(mapa[`${prefixo}_neighborhood`] ?? '').trim();
    if (valor && !/^(bairro\s+)?(null|undefined)$/i.test(valor)) return valor;
  }
  return null;
}

/**
 * Endereço do cliente na nota — o de cobrança, ou o de entrega quando não há
 * cobrança — e os alertas do que veio faltando. Comum às notas de atacado e
 * de varejo.
 */
function enderecoDoCliente(pedidoShopify) {
  const alertas = [];
  const usaCobranca = !!pedidoShopify.billingAddress;
  const endereco = pedidoShopify.billingAddress ?? pedidoShopify.shippingAddress ?? {};
  if (!usaCobranca && pedidoShopify.shippingAddress) {
    alertas.push('Pedido sem endereço de cobrança — usando o endereço de entrega. Confira antes de emitir.');
  }

  const atributosEndereco = enderecoDosAtributos(
    pedidoShopify.customAttributes,
    usaCobranca ? 'billing' : 'shipping'
  );

  let logradouro, numero, bairro, complemento, cidade, uf;
  if (atributosEndereco) {
    ({ logradouro, numero, complemento, cidade, uf } = atributosEndereco);
    if (!numero) {
      alertas.push('Número do endereço veio em branco nos dados do checkout. Preencha o campo à mão.');
    }
  } else {
    ({ logradouro, numero } = separarLogradouro(endereco.address1));
    complemento = endereco.address2 ?? '';
    cidade = endereco.city ?? '';
    uf = endereco.provinceCode ?? '';
    if (logradouro && !numero) {
      alertas.push(`Não foi possível separar o número de "${endereco.address1}". Preencha o campo à mão.`);
    }
  }

  // O bairro não depende do resto do endereço ter vindo dos atributos: mesmo
  // quando a rua sai de address1, o bairro só existe no checkout.
  bairro = extrairBairro(
    pedidoShopify.customAttributes,
    usaCobranca ? ['billing', 'shipping'] : ['shipping', 'billing']
  );
  if (!bairro) {
    bairro = BAIRRO_PADRAO;
    alertas.push(`Bairro não informado no pedido — a nota vai com o bairro "${BAIRRO_PADRAO}".`);
  }

  return {
    alertas,
    empresa: endereco.company,
    campos: {
      endereco: logradouro,
      numero,
      complemento,
      bairro,
      cep: somenteDigitos(endereco.zip),
      cidade,
      uf,
      pais: 'BRASIL',
    },
  };
}

export function montarNotaAtacado(pedidoShopify, classificacao, opcoes = {}) {
  const alertas = [];

  // O markup em uso aparece no quadro de markup da tela do rascunho, e não
  // como alerta: lá ele muda junto quando a pessoa troca o valor.
  const markup = opcoes.markup ?? markupPadrao(classificacao);
  const precosVarejo = [];
  const acessorios = [];

  const endereco = enderecoDoCliente(pedidoShopify);
  alertas.push(...endereco.alertas);

  // Sem CNPJ, a nota sai para o CPF do cliente (pessoa física, não contribuinte).
  const { cnpj } = extrairCnpj(pedidoShopify);
  const cpf = cnpj ? '' : extrairDocumento(pedidoShopify).documento;
  if (!cnpj && !cpf) {
    alertas.push('CPF/CNPJ não localizado no pedido. A nota não pode ser criada sem ele.');
  } else if (cpf && !cpfValido(cpf)) {
    alertas.push(`O CPF ${cpf} não é válido — confira os dígitos. O Tiny vai recusar a nota.`);
  }

  // Volumes é campo da nota, não do cadastro da transportadora — sem ele o
  // Tiny assume 1 e a etiqueta sai errada, então é melhor avisar do que deixar
  // passar batido.
  const volumes = quantidadeDeVolumes(opcoes.volumes);
  // `pesoKg` já resolvido pela hierarquia (resolverPeso em transporte.js) tem
  // a palavra final, inclusive null; sem ele, o metafield `peso` cru.
  const peso = opcoes.pesoKg !== undefined ? opcoes.pesoKg : pesoDaNota(opcoes.peso);
  if (!volumes) {
    alertas.push(
      'Quantidade de volumes não veio do Shopify — a nota vai com 1 volume. Confira antes de despachar.'
    );
  }

  const itens = (pedidoShopify.lineItems ?? []).map((linha) => {
    if (!linha.sku) {
      alertas.push(`Item "${linha.title}" está sem SKU no Shopify.`);
    }

    // Preço da peça já com o desconto dado nela no Shopify (ex.: R$ 20 a menos
    // na peça); o desconto do pedido inteiro não entra aqui — é o markup que
    // faz esse papel na nota.
    const precoVarejo = Number(
      linha.discountedUnitPriceSet?.shopMoney?.amount ?? linha.originalUnitPriceSet?.shopMoney?.amount ?? 0
    );
    precosVarejo.push(precoVarejo);
    const acessorio = ehAcessorio(linha.product?.productType);
    acessorios.push(acessorio);
    const valorUnitario = valorComMarkup(precoVarejo, markupDoItem(markup, acessorio));

    return {
      item: {
        codigo: linha.sku ?? '',
        descricao: linha.title ?? '',
        unidade: 'UN',
        quantidade: Number(linha.quantity ?? 0),
        valor_unitario: valorMonetario(valorUnitario),
        tipo: 'P',
        origem: ORIGEM_MERCADORIA,
        // Teste: vazio no lugar de 'SEM GTIN', para ver se o Tiny emite sem
        // precisar do script do /gtin. Se não emitir, voltar para 'SEM GTIN'.
      },
    };
  });

  if (itens.length === 0) {
    alertas.push('Pedido sem itens. Verifique se a leitura do Shopify foi completa.');
  }

  // Forma de pagamento (e, para franquia com boleto, as 3 parcelas) — ver
  // pagamento.js. As parcelas precisam do total dos itens, por isso isto vem
  // depois de `itens`. Se a pessoa editar itens na tela do rascunho, o hook
  // recalcula os valores das parcelas antes de enviar.
  const totalItens = itens.reduce(
    (soma, { item }) => soma + Number(item.valor_unitario) * Number(item.quantidade),
    0
  );
  // Desconto em dinheiro do pedido (metafield `desconto`) — abate o total da
  // nota, por isso vem antes do pagamento: as parcelas da franquia têm que
  // somar o que o cliente realmente vai pagar, não o total cheio dos itens.
  // Venda para CPF não tem markup (sai pelo preço do Shopify), então o desconto
  // do pedido inteiro entra aqui: sem ele a nota sairia acima do que foi pago.
  const descontoCarrinho = cpf ? Number(pedidoShopify.currentCartDiscountAmountSet?.shopMoney?.amount ?? 0) : 0;
  const { valor: descontoPedido, alertas: alertasDesconto } = montarDesconto({
    desconto: descontoCarrinho || opcoes.desconto,
    total: totalItens,
  });
  alertas.push(...alertasDesconto);

  // Frete: o que o cliente pagou de frete no Shopify. `valor_frete` é do mesmo
  // bloco de `valor_desconto` na nota do Tiny (ver desconto.js) e segue a mesma
  // regra: só entra quando há valor, para a nota não levar campo zerado à toa.
  // Vem antes do pagamento: as parcelas fecham no total da nota, com frete.
  const valorFrete = Number(pedidoShopify.currentShippingPriceSet?.shopMoney?.amount ?? 0);
  const frete = valorFrete > 0 ? { valor_frete: valorMonetario(valorFrete) } : {};

  // Cliente de meia nota: metade do líquido entra como desconto a mais (ver
  // desconto.js). As parcelas, logo abaixo, fecham na metade que sobra.
  const meiaNota = ehMeiaNota(cnpj);
  const valorDesconto = descontoComMeiaNota({
    desconto: descontoPedido,
    totalItens,
    frete: valorFrete,
    meiaNota,
  });

  const { pagamento, alertas: alertasPagamento } = montarPagamento({
    classificacao,
    metodoPagamento: opcoes.metodoPagamento,
    total: Math.max(0, totalItens - valorDesconto),
    frete: valorFrete,
    cnpj,
  });
  alertas.push(...alertasPagamento);


  const payload =
   {

    nota_fiscal: 
    {
      tipo: 'S', // S = saída
      natureza_operacao: NATUREZA_CONTRIBUINTE,
      frete_por_conta: 'D',
      ...frete,
      // Transporte: Correios / Sedex Contrato AG, ou a transportadora anexada
      // ao cliente — ver transporte.js.
      ...(opcoes.transporte ?? TRANSPORTE_PADRAO),
      quantidade_volumes: volumes ?? 1,
      // Peso bruto — com embalagem —, pela hierarquia de resolverPeso (Hub →
      // metafield peso → estimado pelo Shopify). Sem nenhum, a nota vai sem peso.
      ...(peso ? { peso_bruto: peso } : {}),
      // A nota sai com o dia em que é emitida, não o dia do pedido.
      data_emissao: dataBr(),
      numero_pedido_ecommerce: String(pedidoShopify.name ?? '').replace('#', ''),
      // valor_desconto: só aparece quando há desconto — ver desconto.js.
      ...comDesconto({}, valorDesconto),
      // forma_pagamento só existe quando o pagamento é boleto ou PIX (+ parcelas,
      // quando é franquia); nos demais casos não entra nada aqui.
      ...pagamento,
      obs: `Pedido vindo do Shopify: ${String(pedidoShopify.name ?? '').replace('#', '')}`,
      cliente: 
      {
        nome: pedidoShopify.customer?.displayName ?? endereco.empresa ?? '',
        tipo_pessoa: 'J',
        cpf_cnpj: cnpj || cpf,
        // Preenchida depois pela rota do preview (ver inscricaoEstadual.js), que
        // precisa da UF já resolvida aqui e consulta Supabase/SintegrAPI.
        ie: '',
        ...endereco.campos,
        atualizar_cliente: 'N',
      },

      itens,
    },
  };

  return {
    payload: ajustarAoDocumento(payload),
    alertas,
    markup,
    precosVarejo,
    acessorios,
    meiaNota,
    descontoPedido,
  };
}

/** Natureza da operação da nota para cliente com CNPJ. */
export const NATUREZA_CONTRIBUINTE = 'Venda para contribuinte';

/** Natureza da operação da nota para consumidor final (varejo ou CPF). */
export const NATUREZA_VAREJO = 'Venda de mercadorias - não contribuinte';

/** O cliente da nota é pessoa física (CPF, 11 dígitos)? */
export function clienteComCpf(cliente) {
  return somenteDigitos(cliente?.cpf_cnpj).length === 11;
}

/**
 * Tipo de pessoa e natureza da nota B2B conforme o documento do cliente: CPF é
 * pessoa física e não contribuinte; CNPJ, pessoa jurídica e contribuinte. O
 * documento pode ser trocado à mão na conferência, por isso a rota do rascunho
 * chama de novo antes de enviar.
 */
export function ajustarAoDocumento(payload) {
  const nota = payload.nota_fiscal;
  const cpf = clienteComCpf(nota.cliente);
  return {
    ...payload,
    nota_fiscal: {
      ...nota,
      natureza_operacao: cpf ? NATUREZA_VAREJO : NATUREZA_CONTRIBUINTE,
      cliente: { ...nota.cliente, tipo_pessoa: cpf ? 'F' : 'J' },
    },
  };
}

/**
 * Nota de um pedido de varejo da loja online (tela /varejo). Diferente do
 * atacado:
 *
 *   - o cliente é consumidor final, quase sempre pessoa física: CPF (ou CNPJ)
 *     do checkout, sem IE, e a natureza é NATUREZA_VAREJO;
 *   - o item sai pelo preço que o cliente pagou (com o desconto da peça), sem
 *     markup, e o desconto do pedido inteiro (cupom) vai em `valor_desconto`;
 *   - todos os pedidos vão pelos Correios, SEDEX CONTRATO AG, frete por conta
 *     do destinatário (FOB) — confirmado contra nota de varejo real; é o
 *     mesmo TRANSPORTE_PADRAO do atacado. A nota não leva quantidade de
 *     volumes;
 *   - PIX vai como `pix`; cartão fica sem forma de pagamento, como no atacado
 *     (ver pagamento.js). A forma vem do atributo `payment_type` do checkout.
 *
 * @returns {{ payload: object, alertas: string[] }}
 */
export function montarNotaVarejo(pedidoShopify) {
  const valor = (set) => Number(set?.shopMoney?.amount ?? 0);
  const endereco = enderecoDoCliente(pedidoShopify);
  const alertas = [...endereco.alertas];

  const { documento } = extrairDocumento(pedidoShopify);
  if (!documento) {
    alertas.push('CPF/CNPJ não localizado no pedido. A nota não pode ser criada sem ele.');
  }

  const itens = (pedidoShopify.lineItems ?? []).map((linha) => {
    if (!linha.sku) alertas.push(`Item "${linha.title}" está sem SKU no Shopify.`);
    return {
      item: {
        codigo: linha.sku ?? '',
        descricao: linha.title ?? '',
        unidade: 'UN',
        quantidade: Number(linha.quantity ?? 0),
        valor_unitario: valorMonetario(valor(linha.discountedUnitPriceSet ?? linha.originalUnitPriceSet)),
        tipo: 'P',
        origem: ORIGEM_MERCADORIA,
      },
    };
  });
  if (itens.length === 0) {
    alertas.push('Pedido sem itens. Verifique se a leitura do Shopify foi completa.');
  }

  const totalItens = itens.reduce((soma, { item }) => soma + Number(item.valor_unitario) * Number(item.quantidade), 0);
  const desconto = valor(pedidoShopify.currentCartDiscountAmountSet);
  const frete = valor(pedidoShopify.currentShippingPriceSet);

  // A nota tem de fechar no que o cliente pagou: se não fechar, algum
  // desconto ou ajuste do Shopify ficou de fora.
  const totalNota = totalItens - desconto + frete;
  const totalShopify = valor(pedidoShopify.currentTotalPriceSet);
  if (Math.abs(totalNota - totalShopify) > 0.01) {
    alertas.push(
      `O total da nota (R$ ${valorMonetario(totalNota)}) não bate com o total do pedido no Shopify ` +
        `(R$ ${valorMonetario(totalShopify)}). Confira antes de emitir.`
    );
  }

  const tipoPagamento = (pedidoShopify.customAttributes ?? []).find((a) => a.key === 'payment_type')?.value ?? '';
  const pagamento = tipoPagamento.toLowerCase() === 'pix' ? { forma_pagamento: FORMA_PIX } : {};
  const numeroPedido = String(pedidoShopify.name ?? '').replace('#', '');

  const payload = {
    nota_fiscal: {
      tipo: 'S',
      natureza_operacao: NATUREZA_VAREJO,
      frete_por_conta: 'D',
      ...(frete > 0 ? { valor_frete: valorMonetario(frete) } : {}),
      ...TRANSPORTE_PADRAO,
      data_emissao: dataBr(),
      numero_pedido_ecommerce: numeroPedido,
      ...comDesconto({}, desconto),
      ...pagamento,
      obs: `Pedido vindo do Shopify: ${numeroPedido}`,
      cliente: {
        nome: pedidoShopify.customer?.displayName ?? endereco.empresa ?? '',
        tipo_pessoa: documento.length === 14 ? 'J' : 'F',
        cpf_cnpj: documento,
        ie: '',
        ...endereco.campos,
        atualizar_cliente: 'N',
      },
      itens,
    },
  };

  return { payload, alertas };
}

/** Soma dos itens da nota, para conferência visual na tela do rascunho. */
export function totalDaNota(payload) {
  const itens = payload?.nota_fiscal?.itens ?? [];
  const total = itens.reduce(
    (soma, i) => soma + Number(i.item.valor_unitario) * Number(i.item.quantidade),
    0
  );
  return Number(total.toFixed(2));
}

/** Desconto da nota como número, para a tela — campo ausente vira 0. */
export function descontoDaNota(payload) {
  return Number(payload?.nota_fiscal?.[CAMPO_DESCONTO_TINY] ?? 0) || 0;
}

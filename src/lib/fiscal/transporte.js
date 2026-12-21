// transporte.js — o bloco de transporte da nota. O padrão é Correios, Sedex
// Contrato AG; cliente anexado a uma transportadora do cadastro
// (/pedidos/transportadoras) usa a dela, com os dados do nosso cadastro — ver
// transporteDaTransportadora.
//
// Os nomes dos campos e os códigos vêm da documentação da API 2.0
// (nota.fiscal.incluir + tabela de forma de envio):
//
//   - `forma_envio`  'C' = Correios (tabela de forma de envio do Tiny).
//   - `forma_frete`  serviço contratado. A doc só diz "de acordo com o
//     cadastro na Olist", e o cadastro guarda o RÓTULO INTEIRO, com o código
//     entre parênteses — mandar só "03220" cai como "Não definida" na nota.
//     O valor abaixo foi lido de um pedido real desta conta
//     (pedido.obter.php devolve forma_envio/forma_frete; nota.fiscal.obter
//     não devolve nenhum dos dois, então é por lá que se confere).
//   - `transportador` só leva o nome de propósito: CNPJ, IE e endereço saem do
//     cadastro dos Correios dentro do Tiny. Mandar esses campos aqui
//     sobrescreveria o cadastro com dados nossos, que podem estar velhos. O
//     nome tem que bater LETRA POR LETRA com o cadastro, senão o Tiny não
//     encontra a transportadora — por isso a razão social inteira, em caixa
//     alta e sem acento, exatamente como está lá.
//   - `frete_por_conta` fica no montarNota.js, junto do resto da nota, porque
//     é dado da operação (quem paga) e não da transportadora.

/** Transportadora e serviço da nota de atacado/franquia quando o cliente não
 *  tem transportadora anexada. */
export const TRANSPORTE_PADRAO = {
  forma_envio: 'C',
  forma_frete: 'SEDEX CONTRATO AG (03220)',
  transportador: { nome: 'EMPRESA BRASILEIRA DE CORREIOS E TELEGRAFOS' },
};

/** `forma_envio` 'T' = Transportadora (tabela de forma de envio do Tiny). */
const FORMA_ENVIO_TRANSPORTADORA = 'T';

/**
 * Retirada pelo cliente: forma de envio "Transportadora", sem forma de frete
 * (fica "Não definida") e sem transportador. Não pode ir sem `forma_envio` —
 * nota sem forma de envio o Tiny grava com 0 volumes, mesmo recebendo
 * `quantidade_volumes` (pedido #80060, nota 024511: 13 volumes viraram 0).
 */
export const TRANSPORTE_RETIRADA = { forma_envio: FORMA_ENVIO_TRANSPORTADORA };

/**
 * Bloco de transporte para uma linha da tabela `transportadoras`. Diferente
 * dos Correios, a transportadora não precisa existir no Tiny, e este sistema
 * não procura nem cadastra nada lá: a nota leva os dados do nosso cadastro.
 * Pela doc do nota.fiscal.incluir, o Tiny só procura o transportador pelo
 * `nome` (ou `codigo`) e, sem cadastro com esse nome, fica com os campos
 * enviados — por isso eles vão completos (a tela exige todos, menos a IE).
 * Se um dia existir no Tiny uma transportadora com o mesmo nome, o Tiny passa
 * a usar os dados de lá.
 * `forma_frete` só vai quando preenchida — um rótulo que não existe na Olist
 * cai como "Não definida".
 */
export function transporteDaTransportadora(t) {
  const transportador = { nome: t.nome };
  if (t.cnpj) {
    transportador.tipo_pessoa = 'J';
    transportador.cpf_cnpj = t.cnpj;
  }
  if (t.ie) transportador.ie = t.ie;
  if (t.endereco) transportador.endereco = t.endereco;
  if (t.cidade) transportador.cidade = t.cidade;
  if (t.uf) transportador.uf = t.uf;

  return {
    forma_envio: FORMA_ENVIO_TRANSPORTADORA,
    ...(t.forma_frete ? { forma_frete: t.forma_frete } : {}),
    transportador,
  };
}

/**
 * A quantidade de volumes vem do metafield `volume_pedido` do Shopify, que é
 * texto livre: pode chegar "3", "3 volumes" ou o nosso "Não informado". Pega o
 * primeiro número inteiro positivo; devolve null quando não dá para ler, para
 * quem chama avisar em vez de chutar.
 */
export function quantidadeDeVolumes(valor) {
  const numero = parseInt(String(valor ?? '').match(/\d+/)?.[0] ?? '', 10);
  return Number.isInteger(numero) && numero > 0 ? numero : null;
}

/** Fator para kg de cada unidade do metafield de tipo Weight do Shopify. */
const KG_POR_UNIDADE = { GRAMS: 0.001, KILOGRAMS: 1, OUNCES: 0.028349523125, POUNDS: 0.45359237 };

/** Texto livre ("12,5", "12.5 kg", "1.250,3") para número, ou null. */
function numeroDoTexto(valor) {
  const trecho = String(valor ?? '').match(/\d[\d.,]*/)?.[0];
  if (!trecho) return null;
  let texto = trecho.replace(/[.,]$/, '');
  if (texto.includes(',')) {
    // Vírgula é o decimal; ponto, se houver, é milhar.
    texto = texto.replace(/\./g, '').replace(',', '.');
  } else if ((texto.match(/\./g) ?? []).length > 1) {
    // "1.250.000" — só milhar.
    texto = texto.replace(/\./g, '');
  }
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : null;
}

/**
 * Peso das caixas, em kg, do metafield `custom.peso` do pedido — a operação
 * pesa os volumes antes de despachar e grava o total ali. O metafield é do
 * tipo Weight: pela API REST chega como JSON, `{"value":2.5,"unit":"KILOGRAMS"}`
 * (unidade em GRAMS, KILOGRAMS, OUNCES ou POUNDS), e é convertido para kg.
 * Texto livre ("12,5", "12,5 kg") também é aceito, lido como kg — é o caso
 * do atributo do pedido com a mesma chave.
 * Devolve o peso com 3 casas, como o Tiny espera, ou null quando o campo está
 * vazio ou não dá para ler — aí a nota vai sem peso.
 */
export function pesoDaNota(valor) {
  let kg = null;
  let objeto = valor;
  if (typeof valor === 'string' && valor.trim().startsWith('{')) {
    try {
      objeto = JSON.parse(valor);
    } catch {
      objeto = null;
    }
  }
  if (objeto && typeof objeto === 'object') {
    const fator = KG_POR_UNIDADE[String(objeto.unit ?? '').toUpperCase()];
    const numero = Number(objeto.value);
    if (fator && Number.isFinite(numero)) kg = numero * fator;
  } else if (typeof valor === 'number') {
    kg = valor;
  } else {
    kg = numeroDoTexto(valor);
  }
  return kg != null && Number.isFinite(kg) && kg > 0 ? kg.toFixed(3) : null;
}

// ---------------------------------------------------------------------------
// Peso da nota — hierarquia. A nota usa o primeiro peso que existir:
//   1. `custom.peso_hub`: peso da Separação do Hub (medido na balança ou
//      calculado depois da bipagem), com a origem em `custom.peso_hub_origem`;
//   2. `custom.peso`: preenchido à mão no Shopify por quem não usou o Hub;
//   3. estimado pelo Shopify: `totalWeight` do pedido (soma das peças, em g)
//      + PESO_CAIXA_G por volume (`volume_pedido`; ilegível conta como 1).
// Nada disso bloqueia a nota: sem nenhum peso ela vai sem `peso_bruto` e a
// tela avisa.
// ---------------------------------------------------------------------------

/** Peso de cada caixa (volume), em g — espelha PESO_CAIXA_G de
 *  lib/atacado-data.ts do hub-rowa. Mudou lá, muda aqui. */
export const PESO_CAIXA_G = 120;

/** Rótulo da origem do peso, para a tela. */
export const ROTULO_ORIGEM_PESO = {
  hub_medido: 'Hub (medido)',
  hub_calculado: 'Hub (calculado)',
  metafield: 'metafield peso',
  shopify_estimado: 'estimado Shopify',
  sem_peso: 'sem peso',
};

const formatarKg = (kg) => kg.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Resolve o peso bruto da nota pela hierarquia acima.
 *
 * @param {{ pesoHub?: string, pesoHubOrigem?: string, pesoMetafield?: string,
 *   totalWeightG?: string|number, volumes?: string|number }} entrada
 *   metafields crus do pedido; `volumes` é o `volume_pedido` cru.
 * @returns {{ kg: string|null, origem: 'hub_medido'|'hub_calculado'|'metafield'|'shopify_estimado'|'sem_peso',
 *   detalhe?: string, volumes?: number, volumesLidos?: boolean }}
 *   `kg` com 3 casas (como pesoDaNota), ou null em `sem_peso`.
 */
export function resolverPeso({ pesoHub, pesoHubOrigem, pesoMetafield, totalWeightG, volumes } = {}) {
  const hub = pesoDaNota(pesoHub);
  if (hub) {
    const medido = String(pesoHubOrigem ?? '').trim().toLowerCase() === 'medido';
    const origem = medido ? 'hub_medido' : 'hub_calculado';
    return { kg: hub, origem, detalhe: ROTULO_ORIGEM_PESO[origem] };
  }

  const manual = pesoDaNota(pesoMetafield);
  if (manual) return { kg: manual, origem: 'metafield', detalhe: ROTULO_ORIGEM_PESO.metafield };

  const pecasG = Number(totalWeightG ?? 0);
  if (Number.isFinite(pecasG) && pecasG > 0) {
    const lidos = quantidadeDeVolumes(volumes);
    const qtd = lidos ?? 1;
    const kg = pecasG / 1000 + (PESO_CAIXA_G / 1000) * qtd;
    const detalhe =
      `${formatarKg(pecasG / 1000)} kg de peças + ${qtd} × ${PESO_CAIXA_G} g` +
      (lidos ? '' : ' (volumes não informados — contado 1)');
    return { kg: kg.toFixed(3), origem: 'shopify_estimado', detalhe, volumes: qtd, volumesLidos: Boolean(lidos) };
  }

  return { kg: null, origem: 'sem_peso' };
}

/** "7,210 kg — Hub (medido)" para a tela; sem peso, o aviso. */
export function descreverPeso(peso) {
  if (!peso?.kg) return 'sem peso — ninguém pesou e o Shopify não tem o peso das peças';
  const kg = formatarKg(Number(peso.kg));
  if (peso.origem === 'shopify_estimado') return `${kg} kg — estimado Shopify (${peso.detalhe})`;
  return `${kg} kg — ${ROTULO_ORIGEM_PESO[peso.origem] ?? peso.origem}`;
}

// ---------------------------------------------------------------------------
// Metafield `custom.transportadora` do pedido — texto livre digitado no
// Shopify: "correios", "retirada" ou o nome (ou um pedaço do nome) de uma
// transportadora do cadastro. Quando vem preenchido, manda no transporte da
// nota, por cima da transportadora anexada ao cliente.
// ---------------------------------------------------------------------------

function normalizarTexto(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Pedaço mínimo para casar com o nome — "a" ou "tr" casaria com tudo. */
const MINIMO_TRECHO = 3;

/** Palavras que não identificam a transportadora: tipo de empresa, ramo e
 *  ligação. "Azul Transportes" e "AZUL LINHAS AEREAS BRASILEIRAS S.A." só
 *  têm "azul" de significativo — e é por ele que casam. */
const PALAVRAS_GENERICAS = new Set([
  'transporte', 'transportes', 'transportadora', 'transportadoras', 'logistica', 'log',
  'carga', 'cargas', 'cargo', 'encomenda', 'encomendas', 'rodoviario', 'rodoviarios', 'rodoviaria',
  'urgente', 'urgentes', 'servico', 'servicos', 'express', 'expresso', 'entregas',
  'ltda', 'sa', 's', 'a', 'me', 'epp', 'eireli', 'cia', 'companhia',
  'e', 'de', 'do', 'da', 'dos', 'das',
]);

function palavrasSignificativas(normalizado) {
  return normalizado.split(' ').filter((p) => p.length >= 2 && !PALAVRAS_GENERICAS.has(p));
}

/** "Transportadora" sem nome ("transportadora", "Transp.", "via transportadora",
 *  "transportadora do cliente"): a nota vai com a transportadora anexada ao
 *  cliente. */
const PALAVRAS_TRANSPORTADORA = new Set([
  'transportadora', 'transportadoras', 'transportador', 'transportadores',
  'transporte', 'transportes', 'transp', 'tranportadora', 'trasportadora',
]);
const PALAVRAS_DE_LIGACAO = new Set([
  'via', 'por', 'pela', 'pelo', 'com', 'de', 'da', 'do', 'a', 'o', 'na', 'no',
  'cliente', 'dele', 'dela', 'sua', 'propria', 'proprio', 'anexada', 'vinculada', 'cadastrada',
]);

function pedeTransportadoraDoCliente(normalizado) {
  const palavras = normalizado.split(' ');
  return (
    palavras.some((p) => PALAVRAS_TRANSPORTADORA.has(p)) &&
    palavras.every((p) => PALAVRAS_TRANSPORTADORA.has(p) || PALAVRAS_DE_LIGACAO.has(p))
  );
}

/**
 * Lê o metafield e diz qual transporte a nota leva.
 *
 * @param {string} texto valor do metafield
 * @param {object[]} transportadoras linhas da tabela `transportadoras`
 * @returns {{ tipo: 'vazio'|'correios'|'retirada'|'do_cliente'|'transportadora'|'nao_cadastrada'|'ambigua'|'inativa',
 *   texto: string, transportadora?: object, candidatas?: object[] }}
 *   - vazio: metafield em branco — vale a regra antiga (cliente anexado ou Correios);
 *   - do_cliente: "transportadora" sem nome — quem decide é a transportadora
 *     anexada ao cliente, que precisa existir (ver a rota do preview);
 *   - nao_cadastrada / ambigua / inativa: a nota não pode sair até corrigir.
 */
export function resolverTransporte(texto, transportadoras = []) {
  const bruto = String(texto ?? '').trim();
  const alvo = normalizarTexto(bruto);
  if (!alvo) return { tipo: 'vazio', texto: bruto };
  if (alvo === 'correios' || alvo === 'correio') return { tipo: 'correios', texto: bruto };
  if (alvo === 'retirada' || alvo === 'retirar' || alvo === 'retira') return { tipo: 'retirada', texto: bruto };
  if (pedeTransportadoraDoCliente(alvo)) return { tipo: 'do_cliente', texto: bruto };

  // Casa nos dois sentidos: "jadlog" acha "JADLOG LOGISTICA S.A." e
  // "Braspress Transportes Urgentes Ltda" acha "BRASPRESS".
  const casa = (t) => {
    const nome = normalizarTexto(t.nome);
    if (!nome) return false;
    if (nome === alvo) return true;
    return (alvo.length >= MINIMO_TRECHO && nome.includes(alvo)) || (nome.length >= MINIMO_TRECHO && alvo.includes(nome));
  };
  // Sem nenhum trecho em comum, tenta pelas palavras significativas: todas as
  // do lado mais curto têm que estar no outro ("Azul Transportes" acha
  // "AZUL LINHAS AEREAS BRASILEIRAS S.A.").
  const palavrasAlvo = palavrasSignificativas(alvo);
  const casaPorPalavras = (t) => {
    const palavrasNome = palavrasSignificativas(normalizarTexto(t.nome));
    if (!palavrasAlvo.length || !palavrasNome.length) return false;
    const [menor, maior] =
      palavrasAlvo.length <= palavrasNome.length ? [palavrasAlvo, palavrasNome] : [palavrasNome, palavrasAlvo];
    return menor.every((p) => maior.includes(p));
  };
  let encontradas = transportadoras.filter(casa);
  if (encontradas.length === 0) encontradas = transportadoras.filter(casaPorPalavras);
  const ativas = encontradas.filter((t) => t.ativo !== false);

  if (ativas.length === 1) return { tipo: 'transportadora', texto: bruto, transportadora: ativas[0] };
  if (ativas.length > 1) {
    // Nome idêntico desempata ("Jadlog" com "JADLOG" e "JADLOG CARGAS").
    const exata = ativas.filter((t) => normalizarTexto(t.nome) === alvo);
    if (exata.length === 1) return { tipo: 'transportadora', texto: bruto, transportadora: exata[0] };
    return { tipo: 'ambigua', texto: bruto, candidatas: ativas };
  }
  if (encontradas.length > 0) return { tipo: 'inativa', texto: bruto, candidatas: encontradas };
  return { tipo: 'nao_cadastrada', texto: bruto };
}

/** Problema do transporte informado no pedido, para a tela; null quando está ok. */
export function problemaDoTransporte(resolvido) {
  const nomes = (resolvido.candidatas ?? []).map((t) => t.nome).join(', ');
  switch (resolvido.tipo) {
    case 'nao_cadastrada':
      return (
        `O pedido pede a transportadora "${resolvido.texto}" (metafield transportadora), mas ela não está no ` +
        'cadastro de transportadoras. Cadastre antes de criar a nota.'
      );
    case 'ambigua':
      return (
        `"${resolvido.texto}" (metafield transportadora) casa com mais de uma transportadora do cadastro: ${nomes}. ` +
        'Escreva o nome mais completo no Shopify.'
      );
    case 'inativa':
      return (
        `"${resolvido.texto}" (metafield transportadora) é de uma transportadora inativa no cadastro: ${nomes}. ` +
        'Reative ou escolha outra.'
      );
    default:
      return null;
  }
}

/** Bloco de transporte da nota para o transporte resolvido; undefined = regra antiga. */
export function blocoDoTransporte(resolvido) {
  if (resolvido.tipo === 'correios') return TRANSPORTE_PADRAO;
  if (resolvido.tipo === 'retirada') return TRANSPORTE_RETIRADA;
  if (resolvido.tipo === 'transportadora') return transporteDaTransportadora(resolvido.transportadora);
  return undefined;
}

/** Campos da nota que formam o bloco de transporte (ver TRANSPORTE_PADRAO e
 *  transporteDaTransportadora). */
const CAMPOS_DO_TRANSPORTE = ['forma_envio', 'forma_frete', 'transportador'];

/**
 * Troca o bloco de transporte de uma nota já montada. Os campos antigos saem
 * antes — a retirada não tem `transportador`, e sobrar o anterior mandaria a
 * nota com quem não vai levar.
 */
export function trocarTransporte(notaFiscal, bloco) {
  const nota = { ...notaFiscal };
  for (const campo of CAMPOS_DO_TRANSPORTE) delete nota[campo];
  return { ...nota, ...bloco };
}

/**
 * Transporte escolhido à mão na tela do rascunho, só para aquele pedido —
 * não mexe no metafield nem na transportadora anexada ao cliente.
 * `opcao`: 'correios', 'retirada' ou uma linha da tabela `transportadoras`.
 */
export function transporteEscolhido(opcao) {
  if (opcao === 'correios') return { tipo: 'correios', nome: TRANSPORTE_PADRAO.transportador.nome, bloco: TRANSPORTE_PADRAO };
  if (opcao === 'retirada') return { tipo: 'retirada', nome: 'Retirada pelo cliente', bloco: TRANSPORTE_RETIRADA };
  return { tipo: 'transportadora', nome: opcao.nome, id: opcao.id, bloco: transporteDaTransportadora(opcao) };
}

/**
 * Texto da tela para o transporte que entrou na nota, a partir da resposta do
 * preview (`payload`, `transportadora`, `transporteInformado`). `escolhido`
 * (ver transporteEscolhido) passa por cima de tudo.
 */
export function resumoDoTransporte(dados, escolhido = null) {
  if (escolhido?.tipo === 'retirada') return 'Retirada pelo cliente — a nota vai sem transportador (escolhida nesta tela)';
  if (escolhido) return `${escolhido.nome} (escolhida nesta tela, só para este pedido)`;
  const nome = dados?.payload?.nota_fiscal?.transportador?.nome ?? '—';
  const informado = dados?.transporteInformado;
  switch (informado?.tipo) {
    case 'retirada':
      return 'Retirada pelo cliente — a nota vai sem transportador (metafield transportadora)';
    case 'correios':
    case 'transportadora':
      return `${nome} (metafield transportadora: "${informado.texto}")`;
    case 'do_cliente':
      return dados?.transportadora
        ? `${nome} (anexada ao cliente — metafield transportadora: "${informado.texto}")`
        : `"${informado.texto}" pede a transportadora do cliente, mas ele não tem uma anexada — a nota não pode ser criada`;
    case 'nao_cadastrada':
    case 'ambigua':
    case 'inativa':
      return `"${informado.texto}" não resolvida no cadastro — a nota não pode ser criada`;
    default:
      return `${nome} ${dados?.transportadora ? '(anexada ao cliente)' : '(padrão)'}`;
  }
}

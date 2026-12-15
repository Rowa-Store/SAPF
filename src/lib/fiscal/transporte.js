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

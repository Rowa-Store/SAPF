// pecasEmRascunhos.js — relatório de peças em rascunhos (/pedidos/pecas).
//
// A pessoa digita os nomes das peças (uma por linha); cada item de rascunho
// cujo modelo é uma delas entra no relatório. O modelo é o título do produto
// sem a cor ("Regata Assimétrica - Preto" → "Regata Assimétrica"), comparado
// sem acento, sem caixa e sem ordem das palavras: "Top Heart Halter Bicolor"
// acha o produto "Top Heart Bicolor Halter". Precisa ter as mesmas palavras,
// não só algumas: "Top Assimétrico Heart" não é "Top Heart Assimétrico Bicolor".
//
// Sem dependência de servidor: a rota filtra com `pecasDoRascunho` e a tela
// agrupa com `montarRelatorio`.

const ORDEM_TAMANHOS = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'U'];

// `tipo`: o filtro da tela — rascunho (ainda não virou pedido) ou pedido.
export const GRUPOS = [
  { chave: 'aberto', tipo: 'rascunho', titulo: 'Rascunhos em aberto', descricao: 'Ainda não viraram pedido.' },
  {
    chave: 'pendente',
    tipo: 'pedido',
    titulo: 'Pedidos gerados e ainda não enviados',
    descricao: 'O rascunho virou pedido, mas o pedido ainda não foi enviado.',
  },
  { chave: 'enviado', tipo: 'pedido', titulo: 'Pedidos já enviados', descricao: 'Só para consulta: essas peças já saíram.' },
];

function chaveDoModelo(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

/** "Regata Assimétrica - Preto" → { modelo: "Regata Assimétrica", cor: "Preto" }. */
function separarTitulo(titulo) {
  const texto = String(titulo ?? '').trim();
  const corte = texto.lastIndexOf(' - ');
  return corte > 0 ? { modelo: texto.slice(0, corte).trim(), cor: texto.slice(corte + 3).trim() } : { modelo: texto, cor: '' };
}

/** Texto digitado → nomes das peças, um por linha, sem vazios nem repetidos. */
export function lerPecas(texto) {
  const vistos = new Set();
  return String(texto ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !vistos.has(chaveDoModelo(l)) && vistos.add(chaveDoModelo(l)));
}

/** Quantos números a busca por pedido aceita de uma vez (uma página do Shopify). */
export const MAXIMO_DE_NUMEROS = 100;

/**
 * Números de rascunho e de pedido digitados, separados por espaço, vírgula,
 * ponto e vírgula ou linha: "d48213, #88595" → validos ["#D48213", "#88595"].
 * O que não é número de rascunho (#D123) nem de pedido (#123) vai em `invalidos`.
 */
export function lerNumeros(texto) {
  const validos = [];
  const invalidos = [];
  for (const parte of String(texto ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const numero = `#${parte.replace(/^#/, '').toUpperCase()}`;
    if (!/^#D?\d+$/.test(numero)) invalidos.push(parte);
    else if (!validos.includes(numero)) validos.push(numero);
  }
  return { validos, invalidos };
}

/** Os itens do rascunho que são das `pecas`, com o nome da peça como foi digitado. */
export function pecasDoRascunho(rascunho, pecas) {
  const porChave = new Map(pecas.map((p) => [chaveDoModelo(p), p]));
  return rascunho.itens.flatMap((item) => {
    const { modelo, cor } = separarTitulo(item.produto);
    const peca = porChave.get(chaveDoModelo(modelo));
    return peca ? [{ peca, cor, tamanho: item.tamanho, quantidade: item.quantidade }] : [];
  });
}

/**
 * O relatório só com os grupos dos `tipos` marcados (rascunho, pedido). Os
 * cancelados são pedidos: somem quando "pedido" não está marcado.
 */
export function filtrarRelatorio(relatorio, tipos) {
  return {
    ...relatorio,
    grupos: relatorio.grupos.filter((g) => tipos.includes(g.tipo)),
    cancelados: tipos.includes('pedido') ? relatorio.cancelados : [],
  };
}

/** aberto | pendente | enviado | cancelado (pedido cancelado ou apagado — fica fora). */
export function grupoDoRascunho(rascunho) {
  if (rascunho.aberto) return 'aberto';
  if (!rascunho.pedido || rascunho.pedido.cancelado) return 'cancelado';
  return rascunho.pedido.enviado ? 'enviado' : 'pendente';
}

/** Tamanhos na ordem da grade (PP, P, M, G…); os desconhecidos no fim, em ordem alfabética. */
export function ordenarTamanhos(tamanhos) {
  const posicao = (t) => {
    const i = ORDEM_TAMANHOS.indexOf(String(t).toUpperCase());
    return i < 0 ? ORDEM_TAMANHOS.length : i;
  };
  return [...new Set(tamanhos)].sort((a, b) => posicao(a) - posicao(b) || a.localeCompare(b));
}

/** Soma os itens por peça e cor: [{ peca, cor, porTamanho: { P: 3 }, total }], na ordem das peças digitadas. */
export function somarPorCor(itens, pecas) {
  const linhas = new Map();
  for (const { peca, cor, tamanho, quantidade } of itens) {
    const chave = `${peca}|${cor}`;
    if (!linhas.has(chave)) linhas.set(chave, { peca, cor, porTamanho: {}, total: 0 });
    const linha = linhas.get(chave);
    linha.porTamanho[tamanho] = (linha.porTamanho[tamanho] ?? 0) + quantidade;
    linha.total += quantidade;
  }
  return [...linhas.values()].sort((a, b) => pecas.indexOf(a.peca) - pecas.indexOf(b.peca) || a.cor.localeCompare(b.cor));
}

/**
 * Os rascunhos achados (cada um com `pecas`, a saída de `pecasDoRascunho`)
 * separados nos GRUPOS, com o resumo por peça/cor/tamanho de cada grupo.
 */
export function montarRelatorio(rascunhos, pecas) {
  const tamanhos = ordenarTamanhos(rascunhos.flatMap((r) => r.pecas.map((i) => i.tamanho)));
  const grupos = GRUPOS.map((g) => {
    const doGrupo = rascunhos
      .filter((r) => grupoDoRascunho(r) === g.chave)
      .sort((a, b) => a.criado.localeCompare(b.criado))
      .map((r) => ({ ...r, linhas: somarPorCor(r.pecas, pecas) }));
    const itens = doGrupo.flatMap((r) => r.pecas);
    return { ...g, rascunhos: doGrupo, resumo: somarPorCor(itens, pecas), total: itens.reduce((s, i) => s + i.quantidade, 0) };
  });
  const cancelados = rascunhos
    .filter((r) => grupoDoRascunho(r) === 'cancelado')
    .map((r) => ({ ...r, total: r.pecas.reduce((s, i) => s + i.quantidade, 0) }));
  const porPeca = Object.fromEntries(pecas.map((p) => [p, 0]));
  for (const r of rascunhos) for (const i of r.pecas) porPeca[i.peca] += i.quantidade;
  return { tamanhos, grupos, cancelados, porPeca };
}

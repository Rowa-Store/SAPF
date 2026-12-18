// descricao.js — separa "Modelo - Cor - Tamanho" da descrição da nota e
// gera as chaves que juntam as variações num pai só. Porte de
// limpar_descricao, chave_modelo e slug_sku do montar_planilha.py.

import { norm, semAcento } from './util.js';

/** Tamanho no fim da descrição (copiado do script original). */
export const RE_TAM =
  /^(PP|P|M|G|GG|XG|XGG|EG|EGG|EXG|XP|XS|S|L|XL|XXL|G[1-5]|U|UN|UNICO|TU|\d{2}|\d{2}\/\d{2}|(PP|P|M|G|GG|XG|XL|S|L)\/(PP|P|M|G|GG|XG|XL|S|L))$/i;

/** Tamanho no fim do SKU, para tirar do prefixo do pai quando o modelo tem um filho só. */
export const RE_TAM_SKU = /(?:[A-Z]{1,3}\/[A-Z]{1,3}|\/[A-Z]{1,3}|XGG|EGG|PP|GG|XG|EG|P|M|G|U)$/i;

const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'para']);

/** Palavras do nome, sem acento, sem "de/da/do/com/para", ordenadas: "Top Heart Assimetrico" = "Top Assimetrico Heart". */
export function chaveModelo(nome) {
  const pal = (norm(nome).match(/[a-z0-9]+/g) ?? []).filter((p) => !STOP.has(p));
  return pal.sort().join(' ');
}

/** "Meia Canelada Rowa" → "MEIA-CANELADA-ROWA". */
export function slugSku(nome) {
  return semAcento(nome)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * 'Macaquinho Nay - Azul Indigo - Azul Indigo - M' → partes sem repetição.
 * O tamanho sai em maiúsculas ("Calca Cool - Marrom - p" → "P"): a Olist
 * trata "p" e "P" como variações diferentes do mesmo pai. [MELHORIA]
 *
 * @returns {{ limpa: string, modelo: string, cor: string, tamanho: string }}
 */
export function limparDescricao(desc) {
  const partes = String(desc ?? '')
    .split(/\s+-\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!partes.length) return { limpa: desc, modelo: desc, cor: '', tamanho: '' };
  let tamanho = '';
  if (partes.length >= 2 && RE_TAM.test(semAcento(partes[partes.length - 1]).toUpperCase().replace(/ /g, ''))) {
    tamanho = partes.pop().toUpperCase();
  }
  const modelo = partes[0];
  const cores = [];
  for (const c of partes.slice(1)) {
    const nc = norm(c);
    const palavras = nc.split(' ');
    const repetida = cores.some((x) => {
      const nx = norm(x);
      const px = new Set(nx.split(' '));
      return nc === nx || palavras.every((p) => px.has(p));
    });
    if (!repetida) cores.push(c);
  }
  const cor = cores.join(' - ');
  const limpa = [modelo, ...cores, ...(tamanho ? [tamanho] : [])].join(' - ');
  return { limpa, modelo, cor, tamanho };
}

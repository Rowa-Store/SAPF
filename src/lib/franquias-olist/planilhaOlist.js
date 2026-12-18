// planilhaOlist.js — o .xls de importação de produtos da Olist (64 colunas,
// aba "Planilha 1"), um por categoria. Cada pai vem seguido dos filhos, na
// ordem de montarLote. Célula vazia fica sem valor (como o xlwt do script
// original), e não com texto vazio.

import * as XLSX from 'xlsx';
import { COLUNAS } from '../olist/planilhaTiny.js';
import { NOME_CAT } from './categoria.js';
import { semAcento } from './util.js';

export { COLUNAS };

/** Linhas de montarLote → matriz com o cabeçalho do modelo. */
export function matrizOlist(linhas) {
  return [
    COLUNAS,
    ...linhas.map((r) => COLUNAS.map((c) => (r[c] === undefined || r[c] === null || r[c] === '' ? null : r[c]))),
  ];
}

/** Buffer de um .xls (BIFF8) a partir de uma matriz. */
export function xlsDaMatriz(matriz, aba = 'Planilha 1') {
  const folha = XLSX.utils.aoa_to_sheet(matriz);
  const pasta = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta, folha, aba);
  return XLSX.write(pasta, { bookType: 'xls', type: 'buffer' });
}

export function gerarPlanilhaOlist(linhas) {
  return xlsDaMatriz(matrizOlist(linhas));
}

/** "Rowex Fitness Ltda" → "ROWEX_FITNESS_LTDA". */
export function slugArquivo(nome) {
  return (
    semAcento(nome)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'FRANQUIA'
  );
}

/** Base dos nomes: produtos_<FRANQUIA>_NF<numeros>. */
export function nomeBase(franquia, numeros) {
  const nfs = numeros.map((n) => String(n).replace(/\D/g, '')).join('-');
  return `produtos_${slugArquivo(franquia)}_NF${nfs}`;
}

/** Nome da planilha de uma categoria, igual ao da skill original:
 *  produtos_JUNDIAI_NF024511-024619_olist_vestuario.xls. */
export function nomePlanilha(base, categoria) {
  return `${base}_olist_${categoria}.xls`;
}

/** Arquivos do lote: { nome, categoria, rotulo, buffer, linhas }. */
export function planilhasDoLote(resultado, base) {
  return Object.entries(resultado.porCategoria).map(([cat, { linhas }]) => ({
    nome: nomePlanilha(base, cat),
    categoria: cat,
    rotulo: `Produtos: ${NOME_CAT[cat]}`,
    linhas: linhas.length,
    buffer: gerarPlanilhaOlist(linhas),
  }));
}

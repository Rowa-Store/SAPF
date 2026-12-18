// lerExportacaoOlist.js — lê a exportação de produtos da conta Olist da
// franquia (.xls/.xlsx no formato da planilha de importação) ou uma planilha
// já importada antes. Substitui o --existentes do script: dá os SKUs que a
// conta já tem (inclusive com espaço), o pai de cada filho, o pai de cada
// modelo e o estoque atual (para a planilha de inventário).

import * as XLSX from 'xlsx';
import { chaveModelo } from './descricao.js';
import { lerNumero } from './util.js';

export { juntarExistentes, existentesDeLinhas } from './existentes.js';

const texto = (v) => {
  if (v === null || v === undefined) return '';
  // Número inteiro grande (SKU só de dígitos) sem notação científica nem ".0".
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  return String(v).trim();
};

/** @param {Buffer|Uint8Array|ArrayBuffer} dados */
export function lerExportacaoOlist(dados, arquivo = '') {
  const pasta = XLSX.read(dados, { type: dados instanceof ArrayBuffer ? 'array' : 'buffer' });
  const folha = pasta.Sheets[pasta.SheetNames[0]];
  const linhas = XLSX.utils.sheet_to_json(folha, { header: 1, raw: true, defval: null });
  const out = { skus: [], paiDe: {}, paiPorModelo: {}, estoque: {}, arquivos: [arquivo], avisos: [] };
  if (!linhas.length) {
    out.avisos.push(`${arquivo}: planilha vazia.`);
    return out;
  }
  const hdr = linhas[0].map((h) => texto(h));
  const ix = (nome) => hdr.indexOf(nome);
  const isku = ix('Código (SKU)') >= 0 ? ix('Código (SKU)') : ix('Código');
  const ipai = ix('Código do pai');
  const itipo = ix('Tipo do produto');
  const idesc = ix('Descrição');
  const iest = ix('Estoque') >= 0 ? ix('Estoque') : ix('Saldo em estoque');
  if (isku < 0) {
    out.avisos.push(`${arquivo}: não tem a coluna 'Código (SKU)'.`);
    return out;
  }
  const skus = new Set();
  for (const row of linhas.slice(1)) {
    const sku = texto(row[isku]);
    if (!sku) continue;
    skus.add(sku);
    if (ipai >= 0 && texto(row[ipai])) out.paiDe[sku] = texto(row[ipai]);
    if (itipo >= 0 && idesc >= 0 && texto(row[itipo]) === 'V') out.paiPorModelo[chaveModelo(texto(row[idesc]))] = sku;
    if (iest >= 0) {
      const n = lerNumero(row[iest]);
      if (n !== null) out.estoque[sku] = n;
    }
  }
  out.skus = [...skus];
  if (iest < 0) out.avisos.push(`${arquivo}: sem a coluna 'Estoque' — a planilha de inventário não sai com o saldo certo.`);
  return out;
}


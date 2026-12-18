// conferir-planilha.mjs — confere uma planilha de importação da Olist já
// gerada (pela skill original ou pela tela) contra a montagem atual de
// src/lib/franquias-olist: refaz os itens a partir das linhas-filho (SKU,
// descrição, quantidade, custo, NCM, origem e preço), monta de novo e compara
// célula a célula — pais, agrupamento, variações e ordem das linhas.
//
//   node scripts/conferir-planilha.mjs produtos_X_NF..._olist_vestuario.xls
//
// Serve para quando não há as notas originais, só a planilha. Não confere a
// extração da nota nem a consulta ao Shopify (o preço vem da própria planilha).

import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { montarLote } from '../src/lib/franquias-olist/montarLote.js';
import { matrizOlist } from '../src/lib/franquias-olist/planilhaOlist.js';

const arquivo = process.argv[2];
if (!arquivo) {
  console.error('Uso: node scripts/conferir-planilha.mjs <planilha.xls>');
  process.exit(2);
}
const ex = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(arquivo)).Sheets['Planilha 1'], { header: 1, defval: null });
const H = ex[0];
const c = (r, n) => r[H.indexOf(n)];
const shopify = {};
const itens = ex
  .slice(1)
  .filter((r) => c(r, 'Tipo do produto') === 'S')
  .map((r) => {
    const sku = String(c(r, 'Código (SKU)'));
    shopify[sku] = { preco: c(r, 'Preço'), barcode: c(r, 'GTIN/EAN') ?? '' };
    return {
      sku,
      sku_bruto: sku,
      descricao: c(r, 'Descrição'),
      ncm: String(c(r, 'NCM (Classificação fiscal)') ?? '').replace(/\D/g, ''),
      origem: c(r, 'Origem'),
      quantidade: c(r, 'Estoque') ?? 0,
      valor_unitario: c(r, 'Preço de custo'),
      valor_total: (c(r, 'Estoque') ?? 0) * c(r, 'Preço de custo'),
    };
  });
const soma = Math.round(itens.reduce((s, i) => s + i.valor_total, 0) * 100) / 100;
const temGtin = ex.slice(1).some((r) => c(r, 'GTIN/EAN'));
const r = montarLote({
  notas: [{ numero: '1', fonte: 'xml', itens, soma_itens: soma, valor_total_produtos: soma, destinatario: {}, markups: { vestuario: 2.2, acessorios: 2 }, avisos: [] }],
  shopify,
  opcoes: { gtin: temGtin },
});
const js = matrizOlist(r.linhas);
const porSku = new Map(ex.slice(1).map((row) => [row[1], row]));
let difs = 0;
const mostrar = (m) => difs++ < 50 && console.log(m);
for (const row of js.slice(1)) {
  const e = porSku.get(row[1]);
  if (!e) {
    mostrar(`só na montagem atual: ${row[1]} (${row[2]})`);
    continue;
  }
  for (let i = 0; i < H.length; i += 1) {
    const a = e[i] ?? null;
    const b = row[i] ?? null;
    const igual = a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.005);
    if (!igual) mostrar(`${row[1]} ${H[i]}: planilha ${JSON.stringify(a)} x atual ${JSON.stringify(b)}`);
  }
}
const atuais = new Set(js.slice(1).map((x) => x[1]));
for (const row of ex.slice(1)) if (!atuais.has(row[1])) mostrar(`só na planilha: ${row[1]} (${row[2]})`);
const mesmaOrdem = ex.slice(1).map((x) => x[1]).join('|') === js.slice(1).map((x) => x[1]).join('|');
console.log(`${ex.length - 1} linhas na planilha, ${js.length - 1} na montagem atual; ${difs} diferença(s); ordem ${mesmaOrdem ? 'igual' : 'DIFERENTE'}.`);
process.exit(difs || !mesmaOrdem ? 1 : 0);

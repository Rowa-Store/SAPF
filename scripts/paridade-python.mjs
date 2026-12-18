// paridade-python.mjs — confere o módulo JS (src/lib/franquias-olist) contra
// os scripts Python originais (docs/referencia-danfe-olist/scripts) sobre os
// mesmos XMLs: itens extraídos e linhas das planilhas, célula a célula.
//
//   PYTHON=/caminho/do/venv/bin/python node scripts/paridade-python.mjs [nota.xml ...]
//
// O Python precisa de xlrd e xlwt (pip install xlrd xlwt). Sem arquivos, usa
// os exemplos de docs/referencia-danfe-olist/exemplos. Markup: vestuário
// 54,54% e acessórios 50% em todas as notas. Diferenças esperadas pelas
// [MELHORIA]s (tamanho em maiúsculas, preço de SKU fora do Shopify) são
// listadas à parte e não reprovam.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as XLSX from 'xlsx';
import { extrairNfeXml } from '../src/lib/franquias-olist/extrairNfeXml.js';
import { montarLote } from '../src/lib/franquias-olist/montarLote.js';
import { matrizOlist } from '../src/lib/franquias-olist/planilhaOlist.js';
import { markupDoDesconto } from '../src/lib/franquias-olist/util.js';

const raiz = resolve(new URL('..', import.meta.url).pathname);
const ref = join(raiz, 'docs/referencia-danfe-olist');
const python = process.env.PYTHON || 'python3';
const exemplos = join(ref, 'exemplos');
const arquivos = process.argv.slice(2).length
  ? process.argv.slice(2).map((a) => resolve(a))
  : readdirSync(exemplos).filter((f) => f.endsWith('.xml')).sort().map((f) => join(exemplos, f));
const tsv = process.env.SHOPIFY_TSV || join(exemplos, 'shopify.tsv');
const tmp = mkdtempSync(join(tmpdir(), 'paridade-'));
let falhas = 0;
const falha = (m) => {
  falhas += 1;
  console.log(`  ✗ ${m}`);
};

// ---- 1) extração
const notasJs = [];
const jsons = [];
for (const arq of arquivos) {
  const saida = join(tmp, `${arq.split('/').pop()}.json`);
  execFileSync(python, ['-I', join(ref, 'scripts/extrair_nfe.py'), arq, '-o', saida], { stdio: 'pipe' });
  const py = JSON.parse(readFileSync(saida, 'utf8'));
  const js = extrairNfeXml(readFileSync(arq, 'utf8'), arq);
  console.log(`NF ${js.numero}: ${js.itens.length} itens (Python ${py.itens.length})`);
  if (py.itens.length !== js.itens.length) falha('quantidade de itens diferente');
  for (const campo of ['numero', 'serie', 'valor_total_produtos', 'soma_itens']) {
    if (py[campo] !== js[campo]) falha(`${campo}: Python ${py[campo]} x JS ${js[campo]}`);
  }
  py.itens.forEach((a, i) => {
    const b = js.itens[i];
    for (const k of Object.keys(a)) if (JSON.stringify(a[k]) !== JSON.stringify(b?.[k])) falha(`item ${i + 1} ${k}: ${a[k]} x ${b?.[k]}`);
  });
  jsons.push(saida);
  notasJs.push({ ...js, markups: { vestuario: markupDoDesconto(54.54), acessorios: markupDoDesconto(50) } });
}

// ---- 2) montagem
const base = join(tmp, 'produtos_EXEMPLO.xls');
const args = [join(ref, 'scripts/montar_planilha.py')];
for (const j of jsons) args.push('--nota', `${j}=vestuario:54.54,acessorios:50`);
args.push('--shopify', tsv, '--saida', base, '--relatorio', join(tmp, 'rel.md'));
console.log(execFileSync(python, ['-I', ...args], { encoding: 'utf8' }).trim().split('\n')[0]);

const shopify = {};
for (const ln of readFileSync(tsv, 'utf8').split('\n').slice(1)) {
  const [sku, preco, barcode] = ln.split('\t');
  if (sku?.trim()) shopify[sku.trim()] = { preco: Number(preco), barcode: (barcode ?? '').trim() };
}
const r = montarLote({ notas: notasJs, shopify });
const esperadas = [];
for (const [cat, { linhas }] of Object.entries(r.porCategoria)) {
  const pyBuf = readFileSync(base.replace(/\.xls$/, `_${cat}.xls`));
  const py = XLSX.utils.sheet_to_json(XLSX.read(pyBuf).Sheets['Planilha 1'], { header: 1, defval: null });
  const js = matrizOlist(linhas);
  console.log(`${cat}: Python ${py.length - 1} linhas, JS ${js.length - 1}`);
  if (py.length !== js.length) falha(`${cat}: número de linhas diferente`);
  for (let i = 0; i < Math.max(py.length, js.length); i += 1) {
    for (let c = 0; c < 64; c += 1) {
      const a = py[i]?.[c] ?? null;
      const b = js[i]?.[c] ?? null;
      const igual = typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : a === b;
      if (!igual) {
        const sku = js[i]?.[1] ?? py[i]?.[1];
        const sp = shopify[sku];
        const melhoria = (js[0][c] === 'Preço' && !(sp?.preco > 0)) || String(a).toUpperCase() === String(b).toUpperCase();
        const msg = `${cat} linha ${i + 1} ${js[0][c]} (${sku}): Python ${JSON.stringify(a)} x JS ${JSON.stringify(b)}`;
        if (melhoria) esperadas.push(msg);
        else falha(msg);
      }
    }
  }
}
if (esperadas.length) console.log(`Diferenças esperadas pelas melhorias:\n  ${esperadas.join('\n  ')}`);
console.log(falhas ? `\nPARIDADE: ${falhas} diferença(s)` : '\nPARIDADE OK');
process.exit(falhas ? 1 : 0);

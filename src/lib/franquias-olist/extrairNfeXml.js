// extrairNfeXml.js — itens de uma NF-e a partir do XML (o formato
// preferido: o PDF da DANFE quebra SKUs longos). Porte de extrair_xml() do
// extrair_nfe.py, com o mesmo objeto de saída (chaves em snake_case, iguais
// às do JSON do script) e, a mais [MELHORIA]: desconto do item e da nota
// (vDesc), frete, forma de pagamento (tPag) e chave de acesso.

import { XMLParser } from 'fast-xml-parser';

/** '022181' → '022.181' (como fmt_nf do Python). */
export function fmtNf(n) {
  let d = String(n ?? '').replace(/\D/g, '');
  if (!d) return '';
  d = d.padStart(6, '0').slice(-9);
  return d.length > 3 ? `${d.slice(0, -3)}.${d.slice(-3)}` : d;
}

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false, // cProd "0123" continua texto
  trimValues: true,
  isArray: (nome) => ['det', 'detPag'].includes(nome),
});

const txt = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();
const num = (v) => {
  const n = Number(txt(v));
  return Number.isFinite(n) ? n : 0;
};

function acharInfNFe(no) {
  if (!no || typeof no !== 'object') return null;
  if (no.infNFe) return Array.isArray(no.infNFe) ? no.infNFe[0] : no.infNFe;
  for (const filho of Object.values(no)) {
    const achado = acharInfNFe(filho);
    if (achado) return achado;
  }
  return null;
}

/** Fecha a nota como o main() do script: descrição sem espaços duplos, soma e avisos. */
export function finalizarNota(d) {
  for (const it of d.itens) it.descricao = String(it.descricao ?? '').replace(/\s+/g, ' ').trim();
  d.soma_itens = Math.round(d.itens.reduce((s, i) => s + (i.valor_total || 0), 0) * 100) / 100;
  if (d.valor_total_produtos === null || d.valor_total_produtos === undefined) {
    d.avisos.push("Não achei o 'valor total dos produtos' na nota: confira a soma manualmente.");
  } else if (Math.abs(d.soma_itens - d.valor_total_produtos) > 0.05) {
    d.avisos.push(
      `Soma dos itens (${d.soma_itens.toFixed(2)}) diferente do total dos produtos ` +
        `(${d.valor_total_produtos.toFixed(2)}). Algum item pode não ter sido lido.`
    );
  }
  return d;
}

/**
 * @param {string} xml conteúdo do arquivo
 * @param {string} [arquivo] nome do arquivo, só para mostrar
 */
export function extrairNfeXml(xml, arquivo = '') {
  let raiz;
  try {
    raiz = parser.parse(String(xml));
  } catch (e) {
    throw new Error(`XML inválido: ${e.message}`);
  }
  const inf = acharInfNFe(raiz);
  if (!inf) throw new Error('XML sem infNFe: não parece uma NF-e');

  const ide = inf.ide ?? {};
  const emit = inf.emit ?? {};
  const dest = inf.dest ?? {};
  const tot = inf.total?.ICMSTot ?? {};
  const prot = acharProt(raiz);
  const chave = txt(prot?.chNFe) || txt(inf['@Id']).replace(/^NFe/, '');

  const out = {
    arquivo,
    fonte: 'xml',
    numero: fmtNf(txt(ide.nNF)),
    serie: txt(ide.serie),
    emissao: txt(ide.dhEmi) || txt(ide.dEmi),
    chave,
    emitente: { cnpj: txt(emit.CNPJ), nome: txt(emit.xNome) },
    destinatario: { cnpj: txt(dest.CNPJ) || txt(dest.CPF), nome: txt(dest.xNome) },
    valor_total_produtos: txt(tot.vProd) ? num(tot.vProd) : null,
    v_desc_total: num(tot.vDesc),
    v_frete: num(tot.vFrete),
    t_pag: (inf.pag?.detPag ?? []).map((p) => txt(p.tPag)).filter(Boolean),
    itens: [],
    avisos: [],
  };

  for (const det of inf.det ?? []) {
    const prod = det.prod ?? {};
    const icms = det.imposto?.ICMS;
    let orig = '';
    let cst = '';
    const grupo = icms && typeof icms === 'object' ? Object.values(icms)[0] : null;
    if (grupo && typeof grupo === 'object') {
      orig = txt(grupo.orig);
      cst = orig + (txt(grupo.CST) || txt(grupo.CSOSN));
    }
    const sku = txt(prod.cProd);
    const ean = txt(prod.cEAN);
    out.itens.push({
      sku,
      sku_bruto: sku,
      descricao: txt(prod.xProd),
      ncm: txt(prod.NCM),
      cst,
      origem: /^\d+$/.test(orig) ? Number(orig) : null,
      cfop: txt(prod.CFOP),
      unidade: txt(prod.uCom),
      quantidade: num(prod.qCom),
      valor_unitario: num(prod.vUnCom),
      valor_total: num(prod.vProd),
      v_desc: num(prod.vDesc),
      gtin: ean && ean !== 'SEM GTIN' ? ean : '',
    });
  }
  return finalizarNota(out);
}

function acharProt(no) {
  if (!no || typeof no !== 'object') return null;
  if (no.infProt) return no.infProt;
  for (const filho of Object.values(no)) {
    const achado = acharProt(filho);
    if (achado) return achado;
  }
  return null;
}

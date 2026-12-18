// existentes.js — o que a conta Olist da franquia já tem (SKUs, pais,
// estoque), juntando exportações e lotes anteriores. Sem dependências, para
// a tela também usar.

import { chaveModelo } from './descricao.js';

/** Junta várias leituras (várias planilhas da mesma conta). */
export function juntarExistentes(lista) {
  const out = { skus: [], paiDe: {}, paiPorModelo: {}, estoque: {}, arquivos: [], avisos: [] };
  const skus = new Set();
  for (const e of lista) {
    if (!e) continue;
    e.skus.forEach((s) => skus.add(s));
    Object.assign(out.paiDe, e.paiDe);
    Object.assign(out.paiPorModelo, e.paiPorModelo);
    Object.assign(out.estoque, e.estoque);
    out.arquivos.push(...(e.arquivos ?? []));
    out.avisos.push(...(e.avisos ?? []));
  }
  out.skus = [...skus];
  return out;
}

/** Existentes a partir das linhas de lotes já gerados por esta tela (marcados
 *  como importados): SKUs, pais e pai de cada modelo. Sem estoque — o saldo
 *  atual só a exportação da conta tem. */
export function existentesDeLinhas(linhas, arquivo = 'lotes anteriores') {
  const out = { skus: [], paiDe: {}, paiPorModelo: {}, estoque: {}, arquivos: [arquivo], avisos: [] };
  const skus = new Set();
  for (const r of linhas ?? []) {
    const sku = String(r.sku ?? '').trim();
    if (!sku) continue;
    skus.add(sku);
    if (r.pai) out.paiDe[sku] = r.pai;
    if (r.tipo === 'V') out.paiPorModelo[chaveModelo(r.descricao)] = sku;
  }
  out.skus = [...skus];
  return out;
}

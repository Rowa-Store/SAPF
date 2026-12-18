// sku.js — de que forma o SKU de um item da nota deve entrar na Olist.
//
// A DANFE em PDF quebra códigos longos em duas linhas e às vezes separa
// pedaços com espaço ("825012515425XL/ GG"). Geramos todas as formas
// candidatas e quem decide a certa é o Shopify: a primeira candidata que
// existe lá vence. Sem Shopify, vale o SKU sem espaços + a continuação.
//
// Algumas famílias têm espaço DE VERDADE no SKU (a Bermuda Bicolor,
// "4FSS23TFSHM376 25M/M"): os prefixos delas ficam em PREFIXOS_COM_ESPACO e
// ganham a forma com espaço como primeira candidata. Porte de
// candidatos_sku/resolver_sku do montar_planilha.py.

/** Famílias em que o espaço faz parte do SKU (armadilha 1 do contexto). */
export const PREFIXOS_COM_ESPACO = ['4FSS23TFSHM376'];

/** Todas as formas possíveis do SKU do item, na ordem de preferência. */
export function candidatosSku(it, prefixos = PREFIXOS_COM_ESPACO) {
  const bruto = it.sku_bruto || it.sku || '';
  const cont = String(it.continuacao_sku ?? '').trim();
  const junto = bruto.replace(/\s+/g, '');
  const cands = [];
  for (const base of [junto, bruto.trim()]) {
    if (cont) cands.push(base + cont, `${base} ${cont}`);
    cands.push(base);
  }
  for (const pre of prefixos) {
    for (const c of [...cands]) {
      const cj = c.replace(/ /g, '');
      if (cj.startsWith(pre) && cj.length > pre.length) cands.unshift(`${pre} ${cj.slice(pre.length)}`);
    }
  }
  const vistos = new Set();
  const out = [];
  for (const c of cands) {
    if (c && !vistos.has(c)) {
      vistos.add(c);
      out.push(c);
    }
  }
  return out;
}

/** Forma padrão (sem Shopify): sem espaços + continuação, com os prefixos de espaço real. */
export function skuPadrao(it, prefixos = PREFIXOS_COM_ESPACO) {
  const cont = String(it.continuacao_sku ?? '').trim();
  let padrao = (it.sku_bruto || it.sku || '').replace(/\s+/g, '') + cont;
  for (const pre of prefixos) {
    if (padrao.startsWith(pre) && padrao.length > pre.length) padrao = `${pre} ${padrao.slice(pre.length)}`;
  }
  return padrao;
}

/**
 * SKU final do item e se ele existe no Shopify. `shopify` é um objeto
 * sku → dados, com o SKU exatamente como o Shopify devolveu.
 * @returns {[string, boolean]}
 */
export function resolverSku(it, shopify, prefixos = PREFIXOS_COM_ESPACO) {
  const cands = candidatosSku(it, prefixos);
  const chaves = shopify ? Object.keys(shopify) : [];
  if (chaves.length) {
    const low = new Map();
    for (const k of chaves) low.set(k.toLowerCase(), k);
    for (const c of cands) {
      if (Object.prototype.hasOwnProperty.call(shopify, c)) return [c, true];
      if (low.has(c.toLowerCase())) return [low.get(c.toLowerCase()), true];
    }
  }
  return [skuPadrao(it, prefixos), false];
}

/** Candidatos de todos os itens, sem repetir e sem aspas simples (quebram a busca). */
export function candidatosDasNotas(notas, prefixos = PREFIXOS_COM_ESPACO) {
  const vistos = new Set();
  for (const n of notas) {
    for (const it of n.itens) {
      for (const c of candidatosSku(it, prefixos)) {
        if (!c.includes("'")) vistos.add(c);
      }
    }
  }
  return [...vistos];
}

/** Filtros da busca no Shopify, em lotes: "sku:'A' OR sku:'B' …". */
export function filtrosShopify(candidatos, lote = 60) {
  const filtros = [];
  for (let i = 0; i < candidatos.length; i += lote) {
    filtros.push(
      candidatos
        .slice(i, i + lote)
        .map((c) => `sku:'${c}'`)
        .join(' OR ')
    );
  }
  return filtros;
}

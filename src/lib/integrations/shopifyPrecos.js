// shopifyPrecos.js — preço de varejo e código de barras das variantes do
// Shopify por SKU, para a importação de produtos das franquias. Só lê.
//
// Cada filtro é "sku:'A' OR sku:'B' …" (ver filtrosShopify). Formas erradas
// do SKU não voltam, e isso é o esperado: o SKU fica EXATAMENTE como o
// Shopify devolveu (inclusive espaço interno), porque é ele que decide a
// forma certa do código.

import { shopifyGraphQL } from './shopify.js';

const QUERY = `
query PrecosPorSku($q: String!, $after: String) {
  productVariants(first: 250, query: $q, after: $after) {
    nodes { sku price barcode title product { title } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function consultar(variaveis) {
  for (let tentativa = 0; ; tentativa += 1) {
    try {
      return await shopifyGraphQL(QUERY, variaveis);
    } catch (e) {
      if (tentativa < 4 && /throttled|429/i.test(e.message)) {
        await esperar(2000 * (tentativa + 1));
        continue;
      }
      throw e;
    }
  }
}

/** sku → { preco, barcode, titulo } para todos os filtros. */
export async function precosPorSku(filtros) {
  const out = {};
  for (const q of filtros) {
    let after = null;
    do {
      const dados = await consultar({ q, after });
      const pv = dados.productVariants;
      for (const v of pv.nodes) {
        if (!v.sku) continue;
        out[v.sku] = {
          preco: Number(v.price) || 0,
          barcode: v.barcode ?? '',
          titulo: [v.product?.title, v.title && v.title !== 'Default Title' ? v.title : ''].filter(Boolean).join(' - '),
        };
      }
      after = pv.pageInfo.hasNextPage ? pv.pageInfo.endCursor : null;
    } while (after);
  }
  return out;
}

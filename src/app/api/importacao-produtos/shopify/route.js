// POST /api/importacao-produtos/shopify — { notas } → preço e código de
// barras no Shopify de todas as formas candidatas dos SKUs das notas. Só lê.

import { precosPorSku } from '@/lib/integrations/shopifyPrecos';
import { AJUSTES_PADRAO } from '@/lib/franquias-olist/montarLote';
import { candidatosDasNotas, filtrosShopify } from '@/lib/franquias-olist/sku';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request) {
  const corpo = await request.json().catch(() => null);
  if (!Array.isArray(corpo?.notas)) return erroJson('Envie as notas extraídas.', 400);
  const candidatos = candidatosDasNotas(corpo.notas, AJUSTES_PADRAO.prefixosComEspaco);
  const filtros = filtrosShopify(candidatos, 60);
  try {
    const shopify = await precosPorSku(filtros);
    return Response.json({ shopify, candidatos: candidatos.length, consultas: filtros.length });
  } catch (e) {
    return erroJson(`Falha ao consultar o Shopify: ${e.message}`, 502);
  }
}

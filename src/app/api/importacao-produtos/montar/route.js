// POST /api/importacao-produtos/montar — monta o lote (linhas da planilha e
// tudo o que precisa de revisão) sem gerar arquivo. Corpo: { notas (com
// markups confirmados), shopify, existentes, categoriasForcadas, decisoes,
// opcoes }. Só calcula.

import { montarLote } from '@/lib/franquias-olist/montarLote';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request) {
  const corpo = await request.json().catch(() => null);
  if (!Array.isArray(corpo?.notas) || !corpo.notas.length) return erroJson('Envie as notas do lote.', 400);
  try {
    return Response.json({ resultado: montarLote(corpo) });
  } catch (e) {
    return erroJson(`Não deu para montar o lote: ${e.message}`, 422);
  }
}

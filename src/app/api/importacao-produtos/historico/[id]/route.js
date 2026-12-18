// /api/importacao-produtos/historico/[id]
//   - GET   o lote, com o relatório e as linhas geradas (as linhas servem de
//           "produtos que a conta já tem" no próximo lote da franquia).
//   - PATCH { importado: true|false } marca que as planilhas foram importadas na Olist.

import { marcarImportacaoProdutosImportada, obterImportacaoProdutos } from '@/lib/db';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request, { params }) {
  const r = await obterImportacaoProdutos(params.id);
  if (!r.ok) return erroJson(r.erro, r.naoEncontrado ? 404 : 502);
  return Response.json({ lote: r.lote });
}

export async function PATCH(request, { params }) {
  const corpo = await request.json().catch(() => null);
  if (typeof corpo?.importado !== 'boolean') return erroJson('Informe { importado: true | false }.', 400);
  const r = await marcarImportacaoProdutosImportada(params.id, corpo.importado);
  if (!r.ok) return erroJson(r.erro, 502);
  return Response.json({ ok: true });
}

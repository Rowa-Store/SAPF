// GET /api/importacao-produtos/historico[?cnpj=] — lotes já gerados.

import { listarImportacoesProdutos } from '@/lib/db';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  const cnpj = new URL(request.url).searchParams.get('cnpj');
  const r = await listarImportacoesProdutos({ cnpj });
  if (!r.ok) return r.semTabela ? Response.json({ lotes: [], semTabela: true }) : erroJson(r.erro, 502);
  return Response.json({ lotes: r.lotes });
}

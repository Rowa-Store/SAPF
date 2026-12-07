// GET /api/pedidos/pecas?desde=AAAA-MM-DD&peca=...&peca=...&cursor=... — uma
// página de 100 pedidos rascunho do Shopify criados desde o dia (em São
// Paulo), devolvendo só os que têm alguma das peças, já com os itens delas.
// A tela (/pedidos/pecas) chama página por página até `proximo` vir nulo.
// Só lê. Responde 429 quando o Shopify recusa por limite de custo.

import { diaValido, intervaloDoDia } from '@/lib/datas';
import { paginaDeRascunhos } from '@/lib/integrations/shopify';
import { pecasDoRascunho } from '@/lib/pecasEmRascunhos';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  const parametros = new URL(request.url).searchParams;
  const desde = parametros.get('desde');
  const pecas = parametros.getAll('peca').map((p) => p.trim()).filter(Boolean);
  if (!diaValido(desde)) return erroJson('Informe a data inicial (AAAA-MM-DD).', 400);
  if (!pecas.length) return erroJson('Informe ao menos uma peça.', 400);

  try {
    const pagina = await paginaDeRascunhos({
      desde: intervaloDoDia(desde).inicio,
      cursor: parametros.get('cursor') || null,
    });
    const rascunhos = pagina.rascunhos
      .map(({ itens, ...r }) => ({ ...r, pecas: pecasDoRascunho({ itens }, pecas) }))
      .filter((r) => r.pecas.length);
    return Response.json({ lidos: pagina.rascunhos.length, rascunhos, proximo: pagina.proximo });
  } catch (e) {
    return /throttled/i.test(e.message)
      ? erroJson('Limite de chamadas do Shopify atingido.', 429, { limite: true })
      : erroJson(e.message, 502);
  }
}

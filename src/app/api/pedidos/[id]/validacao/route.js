// POST /api/pedidos/[id]/validacao — grava o "Validar valores" de um pop de
// divergência da tela do pedido. Corpo: { tipo: 'total' | 'frete', chave,
// orderName? }. A chave vem da tela e identifica a divergência validada; a
// tela só libera "Emitir nota" quando a chave salva bate com a atual.

import { TIPOS_VALIDACAO, salvarValidacao } from '@/lib/db';
import { usuarioAtual } from '@/lib/supabase/sessao';
import { erroJson, paraGid } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request, { params }) {
  const { id } = await params;
  const corpo = await request.json().catch(() => null);
  if (!corpo) return erroJson('Corpo da requisição inválido: era esperado um JSON.', 400);

  const { tipo, chave, orderName } = corpo;
  if (!TIPOS_VALIDACAO.includes(tipo)) return erroJson(`tipo deve ser ${TIPOS_VALIDACAO.join(' ou ')}.`, 400);
  if (typeof chave !== 'string' || !chave.trim() || chave.length > 200) return erroJson('chave inválida.', 400);

  const usuario = await usuarioAtual().catch(() => null);
  const resultado = await salvarValidacao({
    orderId: paraGid(id),
    orderName,
    tipo,
    chave,
    validadoPor: usuario?.email ?? null,
  });
  if (!resultado.ok) return erroJson(`Não foi possível salvar a validação: ${resultado.erro}`, 502);
  return Response.json(resultado.validacao);
}

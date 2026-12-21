// POST /api/pedidos/[id]/frete  { cep, pesoKg, servico? } — estimativa do
// frete dos Correios para o botão "! frete divergente" da tela do rascunho.
// Passa pelo servidor só para o SAPF_HUB_SECRET não ir ao navegador; quem
// cota é o hub-rowa (ver integrations/hub.js). Só leitura, não toca na nota.

import { estimarFreteNoHub } from '@/lib/integrations/hub';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request, { params }) {
  const { id } = await params;
  const corpo = await request.json().catch(() => null);
  const cep = String(corpo?.cep ?? '').replace(/\D/g, '');
  const pesoKg = Number(corpo?.pesoKg);
  if (cep.length !== 8) return erroJson('CEP de entrega inválido.', 400);
  if (!Number.isFinite(pesoKg) || pesoKg <= 0) return erroJson('Peso inválido.', 400);

  try {
    const estimativa = await estimarFreteNoHub({
      destinationCep: cep,
      pesoKg,
      serviceCode: typeof corpo?.servico === 'string' ? corpo.servico : undefined,
    });
    return Response.json({ estimativa });
  } catch (erro) {
    console.error(`[frete] Falha ao estimar o frete do pedido ${id} no Hub:`, erro.message);
    return erroJson(`Não foi possível estimar o frete: ${erro.message}`, 502);
  }
}

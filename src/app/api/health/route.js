import { bancoDisponivel } from '../../../lib/db.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ok = await bancoDisponivel();
  return Response.json({ ok }, {
    status: ok ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}

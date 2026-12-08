// O relatório de peças em rascunhos virou módulo próprio (/pecas) — o
// endereço antigo continua valendo para quem tem o link salvo.

import { redirect } from 'next/navigation';

export default function PecasAntigo() {
  redirect('/pecas');
}

// Abas da área B2B: as notas (/pedidos) e os cadastros de transportadoras e
// de clientes franqueados. Fica no topo das telas, no lugar do título. Mostra
// só as abas que o papel abre (o atacado vê só os clientes franqueados); com
// uma aba só, nada aparece.

import { podeAcessar } from '@/lib/acessos';
import { usuarioAtual } from '@/lib/supabase/sessao';
import Abas from './Abas';

const ABAS = [
  { href: '/pedidos', rotulo: 'Notas B2B' },
  { href: '/pedidos/transportadoras', rotulo: 'Transportadoras' },
  { href: '/pedidos/clientes', rotulo: 'Clientes franqueados' },
  { href: '/pedidos/importacao-produtos', rotulo: 'Importação de produtos' },
];

export default async function AbasAtacado() {
  const usuario = await usuarioAtual();
  const abas = ABAS.filter((a) => podeAcessar(usuario?.papel, a.href));
  if (abas.length < 2) return null;
  return <Abas abas={abas} rotulo="B2B" />;
}

// GET /api/pedidos/pecas — os rascunhos do Shopify que têm alguma das peças
// (`peca=...&peca=...`), já com os itens delas, para a tela /pedidos/pecas.
// Só lê. Responde 429 quando o Shopify recusa por limite de custo.
//
// Duas buscas:
//   - por período, `desde=AAAA-MM-DD`: uma página de 100 rascunhos criados
//     desde o dia (em São Paulo); a tela chama página por página
//     (`cursor`) até `proximo` vir nulo.
//   - por número, `numero=#D123&numero=#456`: só esses rascunhos e pedidos,
//     numa resposta só (`proximo` nulo), com `naoAchados`.

import { diaValido, intervaloDoDia } from '@/lib/datas';
import { paginaDeRascunhos, rascunhosPorNumero } from '@/lib/integrations/shopify';
import { MAXIMO_DE_NUMEROS, lerNumeros, pecasDoRascunho } from '@/lib/pecasEmRascunhos';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  const parametros = new URL(request.url).searchParams;
  const desde = parametros.get('desde');
  const numeros = lerNumeros(parametros.getAll('numero').join(' '));
  const pecas = parametros.getAll('peca').map((p) => p.trim()).filter(Boolean);
  if (!pecas.length) return erroJson('Informe ao menos uma peça.', 400);
  if (numeros.invalidos.length) return erroJson(`Número inválido: ${numeros.invalidos.join(', ')}.`, 400);
  if (numeros.validos.length > MAXIMO_DE_NUMEROS) {
    return erroJson(`Informe no máximo ${MAXIMO_DE_NUMEROS} números de rascunho ou pedido.`, 400);
  }
  if (!numeros.validos.length && !diaValido(desde)) {
    return erroJson('Informe a data inicial (AAAA-MM-DD) ou os números dos rascunhos ou pedidos.', 400);
  }

  try {
    const pagina = numeros.validos.length
      ? { ...(await rascunhosPorNumero(numeros.validos)), proximo: null }
      : await paginaDeRascunhos({ desde: intervaloDoDia(desde).inicio, cursor: parametros.get('cursor') || null });
    const rascunhos = pagina.rascunhos
      .map(({ itens, ...r }) => ({ ...r, pecas: pecasDoRascunho({ itens }, pecas) }))
      .filter((r) => r.pecas.length);
    return Response.json({
      lidos: pagina.rascunhos.length,
      rascunhos,
      proximo: pagina.proximo,
      naoAchados: pagina.naoAchados ?? [],
    });
  } catch (e) {
    return /throttled/i.test(e.message)
      ? erroJson('Limite de chamadas do Shopify atingido.', 429, { limite: true })
      : erroJson(e.message, 502);
  }
}

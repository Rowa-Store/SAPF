// /api/importacao-produtos/notas-cliente — a importação a partir do CNPJ do
// cliente, em vez de arquivos: as notas de venda que a matriz já emitiu para
// ele no Tiny (conta TINY_API_TOKEN).
//
//   - GET  ?cnpj=&desde=aaaa-mm-dd&ate=aaaa-mm-dd → lista as notas de saída
//          para o CNPJ (datas opcionais), cada uma com o lote em que já
//          entrou, e quais vêm marcadas (`selecionadas`).
//   - POST { ids: [...] } → baixa o XML de cada nota (no máximo
//          MAX_POR_CHAMADA por vez: o Tiny limita as chamadas por minuto) e
//          devolve as notas já lidas, no formato de /extrair.
// Só lê: nada é gravado no Tiny nem no Supabase.

import { listarImportacoesProdutos } from '@/lib/db';
import { extrairNfeXml } from '@/lib/franquias-olist/extrairNfeXml';
import { dataIsoParaTiny, prepararNotasDoCliente, selecaoInicial } from '@/lib/franquias-olist/notasTiny';
import { obterXmlNotaEsperandoLimite, pesquisarNotasPorCnpj } from '@/lib/integrations/tiny';
import { cnpjValido, erroJson, somenteDigitos } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

const MAX_POR_CHAMADA = 10;

export async function GET(request) {
  const busca = new URL(request.url).searchParams;
  const cnpj = somenteDigitos(busca.get('cnpj'));
  if (!(cnpj.length === 11 || cnpjValido(cnpj))) return erroJson('Informe um CNPJ válido do cliente.', 400);

  let brutas;
  try {
    brutas = await pesquisarNotasPorCnpj(cnpj, {
      dataInicial: dataIsoParaTiny(busca.get('desde')),
      dataFinal: dataIsoParaTiny(busca.get('ate')),
    });
  } catch (e) {
    return erroJson(`Não foi possível buscar as notas no Tiny: ${e.message}`, 502);
  }

  const historico = await listarImportacoesProdutos({ cnpj, limite: 500 });
  const notas = prepararNotasDoCliente(brutas, cnpj, historico.lotes);
  return Response.json({ notas, selecionadas: selecaoInicial(notas), historicoDisponivel: historico.ok });
}

export async function POST(request) {
  const corpo = await request.json().catch(() => null);
  const ids = [...new Set((corpo?.ids ?? []).map((id) => String(id).trim()).filter((id) => /^\d+$/.test(id)))];
  if (!ids.length) return erroJson('Informe as notas a ler (ids do Tiny).', 400);
  if (ids.length > MAX_POR_CHAMADA) return erroJson(`No máximo ${MAX_POR_CHAMADA} notas por chamada.`, 400);

  const notas = [];
  const falhas = [];
  // Uma de cada vez: em paralelo, o limite por minuto do Tiny estoura antes.
  for (const id of ids) {
    const rotulo = corpo.numeros?.[id] ? `NF ${corpo.numeros[id]}` : `nota ${id} do Tiny`;
    try {
      const xml = await obterXmlNotaEsperandoLimite(id);
      if (!xml) {
        falhas.push(`${rotulo}: o Tiny não tem o XML autorizado (nota não emitida?)`);
        continue;
      }
      notas.push(extrairNfeXml(xml, `${rotulo} (Tiny)`));
    } catch (e) {
      falhas.push(`${rotulo}: ${e.message}`);
    }
  }
  return Response.json({ notas, falhas });
}

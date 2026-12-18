// POST /api/importacao-produtos/extrair — lê as notas enviadas (XML de NF-e
// ou PDF da DANFE, vários de uma vez, multipart "arquivos") e devolve os
// itens de cada uma, a validação do lote (soma, destinatário, CFOP, tPag) com
// a franquia achada pelo CNPJ no cadastro, e a prévia das categorias.
// Também aceita JSON { notas, falhas }: as notas já lidas do Tiny por
// /notas-cliente (importação pelo CNPJ do cliente), que só passam pela
// validação. Só lê: nada é gravado.

import { listarFranquias, listarImportacoesProdutos } from '@/lib/db';
import { extrairNfePdf } from '@/lib/franquias-olist/extrairNfePdf';
import { extrairNfeXml } from '@/lib/franquias-olist/extrairNfeXml';
import { previaCategorias, validarNotas } from '@/lib/franquias-olist/validacao';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request) {
  if ((request.headers.get('content-type') ?? '').includes('application/json')) {
    const corpo = await request.json().catch(() => null);
    const notas = Array.isArray(corpo?.notas) ? corpo.notas.filter((n) => n && Array.isArray(n.itens)) : [];
    const falhas = Array.isArray(corpo?.falhas) ? corpo.falhas.map(String) : [];
    if (!notas.length) return erroJson(`Nenhuma nota foi lida. ${falhas.join(' ')}`, 422);
    return validarLote(notas, falhas);
  }

  const form = await request.formData().catch(() => null);
  const arquivos = form ? form.getAll('arquivos').filter((a) => typeof a === 'object' && a.size) : [];
  if (!arquivos.length) return erroJson('Envie ao menos um XML ou PDF de nota.', 400);

  const notas = [];
  const falhas = [];
  for (const arq of arquivos) {
    const nome = arq.name || 'nota';
    try {
      const buf = Buffer.from(await arq.arrayBuffer());
      if (/\.pdf$/i.test(nome) || buf.subarray(0, 4).toString() === '%PDF') notas.push(await extrairNfePdf(buf, nome));
      else notas.push(extrairNfeXml(buf.toString('utf8'), nome));
    } catch (e) {
      falhas.push(`${nome}: ${e.message}`);
    }
  }
  if (!notas.length) return erroJson(`Nenhuma nota foi lida. ${falhas.join(' ')}`, 422);
  return validarLote(notas, falhas);
}

async function validarLote(notas, falhas) {
  const { franquias } = await listarFranquias();
  const validacao = validarNotas(notas, franquias);
  for (const f of falhas) validacao.bloqueios.push(`Não deu para ler ${f}`);

  // Nota que já entrou em outro lote desta franquia: aviso, não bloqueio.
  const historico = validacao.destinatario?.cnpj
    ? await listarImportacoesProdutos({ cnpj: validacao.destinatario.cnpj, limite: 200 })
    : { ok: false, lotes: [] };
  for (const n of notas) {
    const antes = historico.lotes.find((l) => (n.chave && l.chaves?.includes(n.chave)) || l.notas?.includes(n.numero));
    if (antes) {
      validacao.avisos.push(
        `NF ${n.numero} já entrou no lote de ${new Date(antes.criado_em).toLocaleDateString('pt-BR')}` +
          `${antes.status === 'importado_olist' ? ', marcado como importado na Olist' : ''}. O estoque pode entrar em dobro.`
      );
    }
  }

  return Response.json({
    notas,
    validacao,
    previa: previaCategorias(notas),
    lotesAnteriores: historico.lotes.filter((l) => l.status === 'importado_olist').map(({ id, criado_em, notas: nfs }) => ({ id, criado_em, notas: nfs })),
    historicoDisponivel: historico.ok,
  });
}

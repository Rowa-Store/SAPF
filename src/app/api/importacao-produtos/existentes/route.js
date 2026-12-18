// POST /api/importacao-produtos/existentes — lê a exportação de produtos da
// conta Olist da franquia (.xls/.xlsx, multipart "arquivos") e devolve os
// SKUs que a conta já tem, o pai de cada filho, o pai de cada modelo e o
// estoque. Só lê.

import { lerExportacaoOlist, juntarExistentes } from '@/lib/franquias-olist/lerExportacaoOlist';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request) {
  const form = await request.formData().catch(() => null);
  const arquivos = form ? form.getAll('arquivos').filter((a) => typeof a === 'object' && a.size) : [];
  if (!arquivos.length) return erroJson('Envie a exportação de produtos da Olist (.xls).', 400);
  const lidos = [];
  for (const arq of arquivos) {
    try {
      lidos.push(lerExportacaoOlist(Buffer.from(await arq.arrayBuffer()), arq.name));
    } catch (e) {
      return erroJson(`Não deu para ler ${arq.name}: ${e.message}`, 422);
    }
  }
  const existentes = juntarExistentes(lidos);
  if (!existentes.skus.length) return erroJson(`Nenhum SKU lido. ${existentes.avisos.join(' ')}`, 422);
  return Response.json({ existentes });
}

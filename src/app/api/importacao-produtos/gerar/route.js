// POST /api/importacao-produtos/gerar — monta o lote de novo (o servidor não
// confia no que a tela calculou) e devolve os arquivos: uma planilha .xls da
// Olist por categoria, a planilha de inventário (SKUs que já existem na
// conta) e o relatório em Markdown, em base64. Grava o lote no histórico
// quando a tabela existe (supabase/importacoes-produtos.sql).
//
// Recusa enquanto houver bloqueio (markup não confirmado, pai com variações
// iguais) ou decisão pendente (notas duplicadas, preço fora do markup).

import { registrarImportacaoProdutos } from '@/lib/db';
import { montarLote } from '@/lib/franquias-olist/montarLote';
import { gerarPlanilhaInventario } from '@/lib/franquias-olist/planilhaInventario';
import { nomeBase, planilhasDoLote } from '@/lib/franquias-olist/planilhaOlist';
import { relatorioMarkdown } from '@/lib/franquias-olist/relatorio';
import { usuarioAtual } from '@/lib/supabase/sessao';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request) {
  const corpo = await request.json().catch(() => null);
  if (!Array.isArray(corpo?.notas) || !corpo.notas.length) return erroJson('Envie as notas do lote.', 400);
  const franquia = corpo.franquia ?? {};
  if (!franquia.cnpj) return erroJson('Informe a franquia do lote.', 400);
  const decisoes = corpo.decisoes ?? {};

  let r;
  try {
    r = montarLote(corpo);
  } catch (e) {
    return erroJson(`Não deu para montar o lote: ${e.message}`, 422);
  }
  const pendentes = [...r.bloqueios];
  if (r.duplicadas.length && !decisoes.duplicadasAceitas) pendentes.push('Decida o que fazer com as notas que parecem a mesma venda.');
  if (r.divergencias.length && !decisoes.divergenciasAceitas) pendentes.push('Decida o que fazer com os preços que não bateram com o markup.');
  if (pendentes.length) return erroJson(pendentes.join(' '), 422, { pendentes });

  const numeros = corpo.notas.map((n) => n.numero);
  const base = nomeBase(franquia.nome || franquia.cnpj, numeros);
  const planilhas = planilhasDoLote(r, base);
  const arquivos = planilhas.map(({ nome, rotulo, linhas, buffer }) => ({
    nome,
    rotulo,
    linhas,
    tipo: 'application/vnd.ms-excel',
    base64: Buffer.from(buffer).toString('base64'),
  }));
  let nomeInventario = null;
  if (r.inventario.length) {
    nomeInventario = `${base.replace(/^produtos_/, 'inventario_')}.xls`;
    arquivos.push({
      nome: nomeInventario,
      rotulo: 'Inventário (SKUs que já existem)',
      linhas: r.inventario.length,
      tipo: 'application/vnd.ms-excel',
      base64: Buffer.from(gerarPlanilhaInventario(r.inventario)).toString('base64'),
    });
  }
  const md = relatorioMarkdown(r, { base, franquia: franquia.nome, arquivos: planilhas, inventario: nomeInventario });
  arquivos.push({
    nome: `relatorio_${base.replace(/^produtos_/, '')}.md`,
    rotulo: 'Relatório',
    tipo: 'text/markdown',
    base64: Buffer.from(md, 'utf8').toString('base64'),
  });

  const usuario = await usuarioAtual().catch(() => null);
  const historico = await registrarImportacaoProdutos({
    criado_por: usuario?.email ?? null,
    franquia_cnpj: franquia.cnpj,
    franquia_nome: franquia.nome ?? null,
    notas: numeros,
    chaves: corpo.notas.map((n) => n.chave).filter(Boolean),
    status: 'gerado',
    markups: Object.fromEntries(corpo.notas.map((n) => [n.numero, n.markups ?? {}])),
    resumo: {
      planilhas: Object.fromEntries(Object.entries(r.porCategoria).map(([c, v]) => [c, { linhas: v.linhas.length, pais: v.pais, filhos: v.filhos, pecas: v.pecas, custo: v.custo }])),
      pecas: r.pecas,
      conflitos: r.conflitos.length,
      inventario: r.inventario.length,
      revisar: r.revisar.length,
    },
    linhas: r.linhas.map((l) => ({
      sku: l['Código (SKU)'],
      pai: l['Código do pai'] ?? null,
      tipo: l['Tipo do produto'],
      descricao: l.Descrição,
      estoque: l.Estoque ?? null,
    })),
    relatorio_md: md,
  });

  return Response.json({ arquivos, relatorio: md, historico: historico.ok ? { id: historico.id } : { erro: historico.erro, semTabela: historico.semTabela } });
}

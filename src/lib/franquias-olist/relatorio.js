// relatorio.js — relatório do lote em Markdown, com o mesmo conteúdo do
// relatório do montar_planilha.py (notas, planilhas, duplicadas, conflitos,
// itens para revisar, SKUs corrigidos, modelos por categoria), mais as
// seções das melhorias (inventário, variações iguais).

import { NOME_CAT } from './categoria.js';
import { brl, descontoDoMarkupPct } from './util.js';

const g = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(4))));

export function textoMarkup(markups = {}) {
  const vs = Object.entries(markups).filter(([, v]) => v > 0);
  if (!vs.length) return '—';
  const um = (v) => `${brl(v, 2)} (${brl(descontoDoMarkupPct(v))}%)`;
  if (new Set(vs.map(([, v]) => v)).size === 1) return um(vs[0][1]);
  return vs.map(([c, v]) => `${NOME_CAT[c].slice(0, 4)}. ${um(v)}`).join(' / ');
}

/**
 * @param {object} r resultado de montarLote
 * @param {object} p { base, franquia, arquivos: [{ nome, categoria }], inventario: nome do arquivo ou null }
 */
export function relatorioMarkdown(r, { base, franquia = '', arquivos = [], inventario = null } = {}) {
  const rel = [];
  rel.push(`# Relatório de importação: \`${base}\`\n`);
  if (franquia) rel.push(`Franquia: **${franquia}**\n`);
  rel.push('## Notas\n');
  rel.push('| NF | Fonte | Destinatário | Markup | Itens | Peças | Soma itens | Total produtos | Confere |');
  rel.push('|---|---|---|---|---|---|---|---|---|');
  for (const n of r.resumoNotas) {
    const ok = n.confere === null ? '—' : n.confere ? 'sim' : '**NÃO**';
    const tot = n.total === null || n.total === undefined ? 'não lido' : brl(n.total);
    rel.push(
      `| ${n.numero} | ${n.fonte} | ${n.destinatario} | ${textoMarkup(n.markups)} | ${n.itens} | ${g(n.pecas)} | ${brl(n.soma)} | ${tot} | ${ok} |`
    );
    for (const av of n.avisos) rel.push(`\n> Aviso NF ${n.numero}: ${av}`);
  }
  rel.push('\n## Planilhas geradas\n');
  rel.push('| Categoria | Arquivo | Linhas | Pais | Filhos/simples | Peças | Custo total |');
  rel.push('|---|---|---|---|---|---|---|');
  for (const [cat, c] of Object.entries(r.porCategoria)) {
    const nome = arquivos.find((a) => a.categoria === cat)?.nome ?? `${base}_olist_${cat}.xls`;
    rel.push(`| ${NOME_CAT[cat]} | \`${nome}\` | ${c.linhas.length} | ${c.pais} | ${c.filhos} | ${g(c.pecas)} | R$ ${brl(c.custo)} |`);
  }
  const cats = Object.keys(r.porCategoria);
  if (cats.length === 1) rel.push(`\nO lote só tem itens de ${NOME_CAT[cats[0]]}, então saiu uma planilha só.`);
  rel.push('');
  if (r.duplicadas.length) {
    rel.push('## ⚠️ Notas que parecem a mesma venda\n');
    for (const [x, y] of r.duplicadas) {
      rel.push(
        `- NF ${x} e NF ${y} têm os mesmos itens, quantidades e valores. Se forem a mesma venda, ` +
          'tire uma delas, senão o estoque entra em dobro.'
      );
    }
    rel.push('');
  }
  if (r.variacoesIguais.length) {
    rel.push('## ⛔ Pais com variações iguais\n');
    for (const v of r.variacoesIguais) rel.push(`- \`${v.pai}\` (${v.modelo}): "${v.variacao}" em ${v.skus.map((s) => `\`${s}\``).join(', ')}`);
    rel.push('');
  }
  if (r.conflitos.length) {
    rel.push('## SKUs tirados da planilha: ajustar à mão na Olist\n');
    rel.push(
      'A conta já tem esses produtos com o SKU em outra forma (com espaço). Importar o SKU certo daria o erro ' +
        '"Variações iguais para o mesmo pai". Lance o estoque na variação existente e corrija o código.\n'
    );
    rel.push('| SKU correto | SKU na Olist | Produto | Categoria | Estoque | Custo | Preço |');
    rel.push('|---|---|---|---|---|---|---|');
    for (const c of r.conflitos) {
      rel.push(
        `| ${c.sku} | ${c.naConta.join(' / ')} | ${c.descricao} | ${NOME_CAT[c.categoria]} | +${g(c.qtd)} | ${brl(c.custo)} | ${brl(c.preco)} |`
      );
    }
    rel.push('');
  }
  if (r.inventario.length) {
    rel.push('## Inventário (SKUs que já existem na conta)\n');
    rel.push(
      'A importação de produtos não muda o estoque de SKU que já existe. ' +
        (inventario ? `Importe \`${inventario}\` em Estoque → Inventário → Importar por planilha.\n` : '\n')
    );
    rel.push('| SKU | Produto | Estoque na conta | Entrada | Saldo final |');
    rel.push('|---|---|---|---|---|');
    for (const i of r.inventario) {
      rel.push(`| ${i.sku} | ${i.descricao} | ${i.estoqueConta === null ? '?' : g(i.estoqueConta)} | +${g(i.quantidade)} | ${g(i.saldo)} |`);
    }
    rel.push('');
  }
  if (r.revisar.length) {
    rel.push('## Itens para revisar\n');
    const vistos = new Set();
    for (const { alvo, motivo } of r.revisar) {
      const k = `${alvo}\u0000${motivo}`;
      if (vistos.has(k)) continue;
      vistos.add(k);
      rel.push(`- \`${alvo}\`: ${motivo}`);
    }
    rel.push('');
  }
  if (r.corrigidos.length) {
    rel.push('## SKUs corrigidos (quebra de linha / espaço da DANFE)\n');
    rel.push('| Como veio na nota | Como ficou | NF |');
    rel.push('|---|---|---|');
    for (const c of r.corrigidos) rel.push(`| \`${c.bruto}\` | \`${c.final}\` | ${c.nota} |`);
    rel.push('');
  }
  for (const cat of cats) {
    rel.push(`## Modelos: ${NOME_CAT[cat]}\n`);
    rel.push('| Modelo | SKU do pai (origem) | Variações | Peças | Categoria por |');
    rel.push('|---|---|---|---|---|');
    for (const m of r.resumoGrupos.filter((x) => x.categoria === cat)) {
      const pai = m.pai === '(simples)' ? '(simples)' : `${m.pai} (${m.origemPai})`;
      rel.push(`| ${m.nome} | ${pai} | ${m.variacoes} | ${g(m.pecas)} | ${m.motivoCategoria} |`);
    }
    rel.push('');
  }
  rel.push('## Como importar\n');
  rel.push('- Olist: Ferramentas → Importação de produtos, **como atualização**, uma planilha por vez.');
  rel.push('- Na pré-visualização, tudo em "atualizados" ou "novos" e nada em "com erros".');
  rel.push('- **Nunca apague produtos para recadastrar.**');
  return `${rel.join('\n')}\n`;
}

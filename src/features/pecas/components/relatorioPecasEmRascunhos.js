// Relatório de peças em rascunhos para PDF: abre uma janela com o relatório
// em HTML próprio para impressão e chama a impressão do navegador — "Salvar
// como PDF" no destino gera o arquivo. Mesmo esquema do relatório do scan de
// GTIN, sem biblioteca de PDF.
//
// Primeiro o resumo de cada grupo (peça × cor × tamanho), depois o detalhe:
// cada rascunho com o pedido, o cliente, a data e as peças dele.

import { diaBr, FUSO_LOJA } from '@/lib/datas';

function esc(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const numero = (n) => Number(n).toLocaleString('pt-BR');
const celula = (n) => `<td class="n">${n ? numero(n) : '<span class="z">–</span>'}</td>`;
const data = (iso) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: FUSO_LOJA });
const documentos = (n) => `${n} ${n === 1 ? 'documento' : 'documentos'}`;

function tabelaResumo(grupo, tamanhos) {
  if (!grupo.resumo.length) return '<p class="sub">Nenhuma peça.</p>';
  const somaTamanho = (t) => grupo.resumo.reduce((s, l) => s + (l.porTamanho[t] ?? 0), 0);
  return `<table class="res">
    <thead><tr><th>Peça</th><th>Cor</th>${tamanhos.map((t) => `<th class="n">${esc(t)}</th>`).join('')}<th class="n">Total</th></tr></thead>
    <tbody>${grupo.resumo
      .map(
        (l) =>
          `<tr><td>${esc(l.peca)}</td><td>${esc(l.cor)}</td>${tamanhos.map((t) => celula(l.porTamanho[t])).join('')}` +
          `<td class="n b">${numero(l.total)}</td></tr>`
      )
      .join('')}</tbody>
    <tfoot><tr><td colspan="2">Total</td>${tamanhos.map((t) => celula(somaTamanho(t))).join('')}<td class="n">${numero(grupo.total)}</td></tr></tfoot>
  </table>`;
}

function tabelaDetalhe(grupo, tamanhos) {
  if (!grupo.rascunhos.length) return '<p class="sub">Nenhum documento.</p>';
  const corpo = grupo.rascunhos
    .map((r) => {
      const n = r.linhas.length;
      const linhas = r.linhas
        .map(
          (l, i) =>
            '<tr>' +
            (i === 0
              ? `<td rowspan="${n}" class="b">${r.nome ? esc(r.nome) : '<span class="z">–</span>'}</td>` +
                `<td rowspan="${n}">${r.pedido ? esc(r.pedido.nome) : '<span class="z">–</span>'}</td>` +
                `<td rowspan="${n}">${r.cliente ? esc(r.cliente) : '<span class="z">sem cliente</span>'}</td>` +
                `<td rowspan="${n}" class="data">${data(r.criado)}</td>`
              : '') +
            `<td>${esc(l.peca)} – ${esc(l.cor)}</td>${tamanhos.map((t) => celula(l.porTamanho[t])).join('')}` +
            `<td class="n b">${numero(l.total)}</td></tr>`
        )
        .join('');
      // Rascunho curto não se parte entre páginas; um longo pode.
      return `<tbody class="doc${n <= 10 ? ' curto' : ''}">${linhas}</tbody>`;
    })
    .join('');
  return `<table class="det">
    <colgroup><col class="c1"><col class="c1"><col class="c3"><col class="c4"><col>${tamanhos.map(() => '<col class="cn">').join('')}<col class="ct"></colgroup>
    <thead><tr><th>Rascunho</th><th>Pedido</th><th>Cliente</th><th>Data</th><th>Peça / cor</th>${tamanhos
      .map((t) => `<th class="n">${esc(t)}</th>`)
      .join('')}<th class="n">Total</th></tr></thead>
    ${corpo}
  </table>`;
}

/** Abre o relatório e a janela de impressão. false se o navegador bloqueou a janela. */
export function abrirRelatorioPdf({ busca, relatorio }) {
  const janela = window.open('', '_blank');
  if (!janela) return false;
  const { grupos, tamanhos, cancelados } = relatorio;
  const gerado = new Date().toLocaleString('pt-BR', { timeZone: FUSO_LOJA, dateStyle: 'short', timeStyle: 'short' });
  const situacao = busca.fim ? '' : ' · <b>busca interrompida: o relatório pode estar incompleto</b>';
  janela.document.write(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Rascunhos e pedidos com peças de outro estoque</title>
<style>
  @page { size: A4; margin: 14mm 12mm 16mm; }
  body { font-family: "Inter", "Helvetica Neue", Arial, sans-serif; font-size: 9pt; color: #1d1d1f; margin: 0; }
  h1 { font-size: 16pt; margin: 0 0 2mm; }
  h2 { font-size: 12pt; margin: 7mm 0 1mm; break-after: avoid; }
  .meta { color: #666; margin-bottom: 4mm; line-height: 1.5; }
  .cards { display: flex; gap: 3mm; margin: 4mm 0; }
  .card { flex: 1; border: 1px solid #ddd; border-radius: 2mm; padding: 3mm; }
  .card .v { font-size: 15pt; font-weight: 700; }
  .card .l { color: #666; font-size: 8pt; }
  table { border-collapse: collapse; width: 100%; margin-bottom: 3mm; }
  th { text-align: left; font-size: 8pt; color: #555; border-bottom: 1.5px solid #333; padding: 1.5mm; }
  td { padding: 1.2mm 1.5mm; border-bottom: 1px solid #eee; vertical-align: top; }
  .n { text-align: right; font-variant-numeric: tabular-nums; width: 9mm; }
  .b { font-weight: 600; }
  .z { color: #bbb; }
  tfoot td { font-weight: 700; border-top: 1.5px solid #333; border-bottom: none; }
  thead { display: table-header-group; }
  table.det { table-layout: fixed; }
  .det col.c1 { width: 17mm; } .det col.c3 { width: 36mm; } .det col.c4 { width: 19mm; }
  .det col.cn { width: 9mm; } .det col.ct { width: 11mm; }
  .det td { overflow-wrap: break-word; }
  .det td.data { white-space: nowrap; }
  tbody.doc.curto { break-inside: avoid; }
  tbody.doc tr:last-child td { border-bottom: 1px solid #bbb; }
  .sub { color: #666; margin: 0 0 2mm; }
  .sec { break-before: page; }
  .nota { color: #666; font-size: 8pt; margin-top: 4mm; }
</style></head><body>
  <h1>Rascunhos e pedidos com peças de outro estoque</h1>
  <div class="meta">
    Peças: ${busca.pecas.map(esc).join(', ')}<br>
    ${busca.numeros.length
      ? `Rascunhos e pedidos da Shopify: ${busca.numeros.map(esc).join(', ')}` +
        (busca.naoAchados.length ? ` (não existem: ${busca.naoAchados.map(esc).join(', ')})` : '')
      : `Rascunhos da Shopify criados de ${esc(diaBr(busca.desde))} até hoje · ${numero(busca.lidos)} rascunhos verificados`}
    · gerado em ${esc(gerado)}${situacao}
  </div>
  <div class="cards">${grupos
    .map((g) => `<div class="card"><div class="v">${numero(g.total)} peças</div><div class="l">${esc(g.titulo)} · ${documentos(g.rascunhos.length)}</div></div>`)
    .join('')}</div>
  ${grupos
    .map(
      (g) =>
        `<h2>${esc(g.titulo)}</h2><p class="sub">${esc(g.descricao)} ${documentos(g.rascunhos.length)}, ${numero(g.total)} peças.</p>` +
        tabelaResumo(g, tamanhos)
    )
    .join('')}
  ${cancelados.length
    ? `<p class="nota">Fora do relatório (pedido cancelado ou apagado): ${cancelados
        .map((r) => `${[r.nome, r.pedido && `pedido ${r.pedido.nome}`].filter(Boolean).map(esc).join(' / ')}, ${numero(r.total)} peças`)
        .join('; ')}.</p>`
    : ''}
  ${grupos
    .filter((g) => g.rascunhos.length)
    .map((g) => `<div class="sec"><h2>${esc(g.titulo)}: detalhes</h2><p class="sub">${esc(g.descricao)}</p>${tabelaDetalhe(g, tamanhos)}</div>`)
    .join('')}
</body></html>`);
  janela.document.close();
  janela.focus();
  janela.print();
  return true;
}

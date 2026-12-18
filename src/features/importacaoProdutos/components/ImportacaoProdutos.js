// /pedidos/importacao-produtos — NF-e de venda da Rowa para uma franquia →
// planilhas de importação de produtos da Olist da franquia (uma por
// categoria: vestuário e acessórios), mais a de inventário e o relatório.
//
// Tudo de uma vez: escolhe o cliente (as notas que a matriz já emitiu para
// ele vêm do Tiny) ou envia os arquivos, e "Gerar planilhas" faz o resto:
// lê as notas, aplica o markup do cadastro (ou o digitado), usa o que a conta
// já tem (a exportação enviada e os lotes já importados), consulta o Shopify,
// monta, gera e baixa. O que a revisão antiga pedia para decidir é decidido
// sozinho e listado no resultado e no relatório:
//   - preço fora do markup: vale o preço do Shopify;
//   - notas que parecem a mesma venda: seguem as duas (avisado);
//   - SKU que a conta já tem com outro espaço: usa o SKU da conta;
//   - Shopify fora do ar: preço calculado pelo markup.
// Só para mesmo quando a Olist recusaria (pai com duas variações iguais) ou
// quando uma nota não pôde ser lida.
// A lógica fica em src/lib/franquias-olist; esta tela só junta as respostas.

'use client';

import { useEffect, useRef, useState } from 'react';
import { NOME_CAT } from '@/lib/franquias-olist/categoria';
import { existentesDeLinhas, juntarExistentes } from '@/lib/franquias-olist/existentes';
import { brl, descontoDoMarkupPct, digitos, lerMarkupOuDesconto } from '@/lib/franquias-olist/util';
import { previaCategorias } from '@/lib/franquias-olist/validacao';
import { ClienteTiny } from './ClienteTiny';

const MARKUP_ACESSORIO_PADRAO = 2.0;
const MARKUP_VESTUARIO_PADRAO = 2.2;
const BLOCO_TINY = 10;

const fmtMarkup = (m) => (m ? `${brl(m, 2)} (${brl(descontoDoMarkupPct(m))}% de desconto)` : '—');
const pecas = (n) => Number(n).toLocaleString('pt-BR');
const dataBr = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');

async function chamar(url, opcoes) {
  const resposta = await fetch(url, opcoes);
  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(corpo.erro ?? `Falha (${resposta.status})`);
  return corpo;
}
const postJson = (url, corpo) =>
  chamar(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });

/** relatorio_<franquia>_<notas>.md, abaixo de 100 caracteres (lote com muitas
 *  notas vira a faixa e a quantidade, como no nomeBase do servidor). */
function nomeRelatorio(lote) {
  const nome = String(lote.franquia_nome ?? lote.franquia_cnpj ?? 'FRANQUIA')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 25);
  const nfs = (lote.notas ?? []).map((n) => String(n).replace(/\D/g, ''));
  let sufixo = `NF${nfs.join('-')}`;
  if (`relatorio_${nome}_${sufixo}.md`.length >= 100) {
    const ord = [...nfs].sort((a, b) => Number(a) - Number(b));
    sufixo = `NF${ord[0]}-${ord[ord.length - 1]}_${nfs.length}NFs`;
  }
  return `relatorio_${nome}_${sufixo}.md`;
}

class Parada extends Error {
  constructor(titulo, itens) {
    super(titulo);
    this.itens = itens;
  }
}

function baixar(arquivo) {
  const bytes = Uint8Array.from(atob(arquivo.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: arquivo.tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = arquivo.nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Lista({ titulo, itens, ok = false }) {
  if (!itens?.length) return null;
  return (
    <div className={`aviso${ok ? ' aviso-ok' : ''}`}>
      <strong>{titulo}</strong>
      <ul>
        {itens.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

function Tabela({ cabecalho, linhas, numericas = [] }) {
  return (
    <div className="tabela-rolavel">
      <table>
        <thead>
          <tr>
            {cabecalho.map((c, i) => (
              <th key={c} className={numericas.includes(i) ? 'num' : undefined}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i}>
              {l.map((v, j) => (
                <td key={j} className={numericas.includes(j) ? 'num' : undefined}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


export default function ImportacaoProdutos() {
  const [origem, setOrigem] = useState('cliente'); // 'cliente' (Tiny) | 'arquivos'
  const [selecao, setSelecao] = useState({ cnpj: '', franquia: null, notas: [], buscando: false });
  const [arquivos, setArquivos] = useState([]);
  const [markupVest, setMarkupVest] = useState('');
  const [markupAcess, setMarkupAcess] = useState('');
  const [nomeArquivos, setNomeArquivos] = useState('');
  const [gtin, setGtin] = useState(null); // null = automático (Rowex ou preencher_gtin)
  const [exportacao, setExportacao] = useState(null);
  const [lendoExportacao, setLendoExportacao] = useState(false);

  const [progresso, setProgresso] = useState(null);
  const [erro, setErro] = useState(null); // { titulo, itens }
  const [resultado, setResultado] = useState(null); // { geracao, r, automaticas, avisos, notas }
  const [importado, setImportado] = useState(false);
  const [historico, setHistorico] = useState(null);
  const inputArquivos = useRef(null);

  useEffect(() => {
    chamar('/api/importacao-produtos/historico')
      .then(setHistorico)
      .catch(() => setHistorico({ lotes: [], erro: true }));
  }, [resultado, importado]);

  // Cliente escolhido: o markup e o nome vêm do cadastro (se ninguém digitou).
  const franquiaSel = origem === 'cliente' ? selecao.franquia : null;
  useEffect(() => {
    setMarkupVest('');
    setMarkupAcess('');
    setNomeArquivos('');
    setGtin(null);
    setResultado(null);
    setErro(null);
  }, [franquiaSel?.cnpj, origem]);

  const gtinAuto = (f, nomeDest = '') => /rowex/i.test(`${f?.apelido ?? ''} ${f?.razao_social ?? ''} ${nomeDest}`) || !!f?.preencher_gtin;
  const mvSugerido = franquiaSel?.markup || MARKUP_VESTUARIO_PADRAO;
  const maSugerido = franquiaSel?.markup_acessorios || MARKUP_ACESSORIO_PADRAO;
  const ocupado = !!progresso;
  const pronto =
    origem === 'cliente' ? !!selecao.cnpj && selecao.notas.length > 0 && !selecao.buscando : arquivos.length > 0;

  async function lerExportacao(lista) {
    if (!lista.length) {
      setExportacao(null);
      return;
    }
    setLendoExportacao(true);
    try {
      const form = new FormData();
      [...lista].forEach((a) => form.append('arquivos', a));
      const { existentes } = await chamar('/api/importacao-produtos/existentes', { method: 'POST', body: form });
      setExportacao(existentes);
    } catch (e) {
      setErro({ titulo: 'Não deu para ler a exportação da Olist', itens: [e.message] });
    } finally {
      setLendoExportacao(false);
    }
  }

  async function lerNotas() {
    if (origem === 'arquivos') {
      setProgresso('Lendo os arquivos…');
      const form = new FormData();
      arquivos.forEach((a) => form.append('arquivos', a));
      return chamar('/api/importacao-produtos/extrair', { method: 'POST', body: form });
    }
    const escolhidas = selecao.notas;
    const notas = [];
    const falhas = [];
    for (let i = 0; i < escolhidas.length; i += BLOCO_TINY) {
      setProgresso(`Baixando as notas do Tiny (${i}/${escolhidas.length})…`);
      const bloco = escolhidas.slice(i, i + BLOCO_TINY);
      const r = await postJson('/api/importacao-produtos/notas-cliente', {
        ids: bloco.map((n) => n.id),
        numeros: Object.fromEntries(bloco.map((n) => [n.id, n.numero])),
      });
      notas.push(...r.notas);
      falhas.push(...r.falhas);
    }
    setProgresso('Conferindo as notas…');
    return postJson('/api/importacao-produtos/extrair', { notas, falhas });
  }

  async function gerar() {
    setErro(null);
    setResultado(null);
    setImportado(false);
    const avisos = [];
    const automaticas = [];
    try {
      // 1. notas
      const ext = await lerNotas();
      const v = ext.validacao;
      if (v.bloqueios.length) throw new Parada('As notas não passaram na conferência', v.bloqueios);
      avisos.push(...v.avisos);
      const f = v.franquia ?? franquiaSel;
      const notas = ext.notas;

      // 2. markup: o digitado, senão o do cadastro, senão o padrão
      const mv = lerMarkupOuDesconto(markupVest) || f?.markup || MARKUP_VESTUARIO_PADRAO;
      const ma = lerMarkupOuDesconto(markupAcess) || f?.markup_acessorios || MARKUP_ACESSORIO_PADRAO;
      if ((markupVest && !lerMarkupOuDesconto(markupVest)) || (markupAcess && !lerMarkupOuDesconto(markupAcess))) {
        throw new Parada('Markup inválido', ['Use o fator (2,2) ou o desconto (54,54%), ou deixe em branco para usar o do cadastro.']);
      }
      const previa = previaCategorias(notas);
      const comMarkup = notas.map((n) => {
        const cats = Object.keys(previa.porNota.find((p) => p.numero === n.numero)?.categorias ?? {});
        return { ...n, markups: Object.fromEntries(cats.map((c) => [c, c === 'acessorios' ? ma : mv])) };
      });

      // 3. o que a conta já tem: exportação enviada + lotes já importados
      const fontes = exportacao ? [exportacao] : [];
      for (const l of ext.lotesAnteriores ?? []) {
        setProgresso('Lendo os lotes já importados…');
        const { lote } = await chamar(`/api/importacao-produtos/historico/${l.id}`);
        fontes.push(existentesDeLinhas(lote.linhas, `lote de ${dataBr(l.criado_em)}`));
      }
      const existentes = fontes.length ? juntarExistentes(fontes) : null;
      if (!exportacao && (ext.lotesAnteriores ?? []).length) {
        avisos.push(
          `Sem a exportação da conta Olist: usei os ${ext.lotesAnteriores.length} lote(s) já importados desta franquia (sem o estoque atual da conta).`
        );
      } else if (!existentes) {
        avisos.push('Nenhum lote anterior desta franquia nem exportação da conta: tratei a conta como vazia. Se ela já tem produtos, envie a exportação e gere de novo.');
      }

      // 4. Shopify
      setProgresso('Consultando preços no Shopify…');
      let shopify = {};
      try {
        shopify = (await postJson('/api/importacao-produtos/shopify', { notas: comMarkup })).shopify;
      } catch (e) {
        automaticas.push(`O Shopify falhou (${e.message}): o preço saiu calculado pelo markup.`);
      }

      // 5. monta; o SKU da conta com outro espaço é adotado e monta de novo
      setProgresso('Montando as planilhas…');
      const usarGtin = gtin ?? gtinAuto(f, v.destinatario?.nome);
      const corpo = {
        notas: comMarkup,
        shopify,
        existentes,
        categoriasForcadas: {},
        decisoes: { ignorarNoCusto: [], usarSkuExistente: {}, duplicadasAceitas: true, divergenciasAceitas: true },
        opcoes: { gtin: usarGtin },
      };
      let { resultado: r } = await postJson('/api/importacao-produtos/montar', corpo);
      if (r.conflitos.length) {
        corpo.decisoes.usarSkuExistente = Object.fromEntries(r.conflitos.map((c) => [c.sku, c.naConta[0]]));
        automaticas.push(
          `${r.conflitos.length} SKU(s) que a conta já tem com outro espaço: usei o SKU da conta (${r.conflitos
            .map((c) => `${c.sku} → ${c.naConta[0]}`)
            .join(', ')}).`
        );
        ({ resultado: r } = await postJson('/api/importacao-produtos/montar', corpo));
      }
      if (r.bloqueios.length) throw new Parada('A Olist recusaria estas planilhas', r.bloqueios);
      if (r.divergencias.length) automaticas.push(`${r.divergencias.length} preço(s) não bateram com o markup: valeu o preço do Shopify.`);
      if (r.duplicadas.length) {
        automaticas.push(
          `Notas que parecem a mesma venda seguiram juntas (${r.duplicadas.map(([a, b]) => `NF ${a} e NF ${b}`).join('; ')}): se for a mesma venda, o estoque entrou em dobro — desmarque uma e gere de novo.`
        );
      }

      // 6. gera e baixa
      setProgresso('Gerando os arquivos…');
      const nome = nomeArquivos.trim() || f?.apelido || f?.razao_social || v.destinatario?.nome || v.destinatario?.cnpj;
      const geracao = await postJson('/api/importacao-produtos/gerar', { ...corpo, franquia: { cnpj: v.destinatario?.cnpj, nome } });
      geracao.arquivos.forEach((a, i) => setTimeout(() => baixar(a), i * 400));
      setResultado({ geracao, r, automaticas, avisos, notas: comMarkup, mv, ma, gtin: usarGtin, nome });
    } catch (e) {
      setErro({ titulo: e instanceof Parada ? e.message : 'Erro', itens: e instanceof Parada ? e.itens : [e.message] });
    } finally {
      setProgresso(null);
    }
  }

  async function marcarImportado(id, valor) {
    try {
      await chamar(`/api/importacao-produtos/historico/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ importado: valor }),
      });
      setImportado((x) => !x);
    } catch (e) {
      setErro({ titulo: 'Erro', itens: [e.message] });
    }
  }

  async function baixarRelatorio(id) {
    try {
      const { lote } = await chamar(`/api/importacao-produtos/historico/${id}`);
      baixar({
        nome: nomeRelatorio(lote),
        tipo: 'text/markdown',
        base64: btoa(unescape(encodeURIComponent(lote.relatorio_md ?? ''))),
      });
    } catch (e) {
      setErro({ titulo: 'Erro', itens: [e.message] });
    }
  }

  const gtinMarcado = gtin ?? gtinAuto(franquiaSel);
  const res = resultado;

  return (
    <>
      <div className="cabecalho-pagina">
        <h2>Importação de produtos para franquia</h2>
      </div>
      <p className="fraco" style={{ marginTop: 0 }}>
        Gera as planilhas que a Olist da franquia importa como atualização de produtos (uma por categoria: vestuário e acessórios), com o
        preço de venda do Shopify, o custo da nota, o estoque, o NCM e a origem. Nada é gravado na Olist nem no Shopify.
      </p>

      <section className="cartao">
        <div className="grupo-botoes" style={{ marginBottom: '0.75rem' }}>
          <button type="button" className={origem === 'cliente' ? undefined : 'secundario'} onClick={() => setOrigem('cliente')} disabled={ocupado}>
            Pelo cliente (notas no Tiny)
          </button>
          <button type="button" className={origem === 'arquivos' ? undefined : 'secundario'} onClick={() => setOrigem('arquivos')} disabled={ocupado}>
            Enviar arquivos
          </button>
        </div>

        {origem === 'cliente' ? (
          <ClienteTiny ocupado={ocupado} onSelecao={setSelecao} />
        ) : (
          <div className="campos">
            <div className="campo-largo">
              <label htmlFor="notas">XML das NF-e (de preferência) ou PDF das DANFEs — várias de uma vez, todas da mesma franquia</label>
              <input
                id="notas"
                ref={inputArquivos}
                type="file"
                multiple
                accept=".xml,.pdf,application/xml,text/xml,application/pdf"
                onChange={(e) => setArquivos([...e.target.files])}
                disabled={ocupado}
              />
            </div>
          </div>
        )}

        <div className="campos" style={{ marginTop: '0.75rem' }}>
          <div>
            <label htmlFor="mk-vest">Markup vestuário</label>
            <input
              id="mk-vest"
              value={markupVest}
              placeholder={`${brl(mvSugerido, 2)}${franquiaSel?.markup ? ' (cadastro)' : ' (padrão)'}`}
              onChange={(e) => setMarkupVest(e.target.value)}
              disabled={ocupado}
            />
            <span className="fraco" style={{ fontSize: '0.8rem' }}>
              {markupVest ? (lerMarkupOuDesconto(markupVest) ? `= ${fmtMarkup(lerMarkupOuDesconto(markupVest))}` : 'valor inválido') : 'em branco: o do cadastro'}
            </span>
          </div>
          <div>
            <label htmlFor="mk-acess">Markup acessórios</label>
            <input
              id="mk-acess"
              value={markupAcess}
              placeholder={`${brl(maSugerido, 2)}${franquiaSel?.markup_acessorios ? ' (cadastro)' : ' (padrão)'}`}
              onChange={(e) => setMarkupAcess(e.target.value)}
              disabled={ocupado}
            />
            <span className="fraco" style={{ fontSize: '0.8rem' }}>
              {markupAcess ? (lerMarkupOuDesconto(markupAcess) ? `= ${fmtMarkup(lerMarkupOuDesconto(markupAcess))}` : 'valor inválido') : 'em branco: o do cadastro'}
            </span>
          </div>
          <div>
            <label htmlFor="nome-franquia">Nome nos arquivos (opcional)</label>
            <input
              id="nome-franquia"
              value={nomeArquivos}
              placeholder={franquiaSel?.apelido || franquiaSel?.razao_social || 'o do cadastro'}
              onChange={(e) => setNomeArquivos(e.target.value)}
              disabled={ocupado}
            />
          </div>
          <div>
            <label htmlFor="exportacao">Exportação de produtos da conta Olist da franquia (opcional, .xls de hoje)</label>
            <input id="exportacao" type="file" multiple accept=".xls,.xlsx" onChange={(e) => lerExportacao(e.target.files)} disabled={ocupado} />
            <span className="fraco" style={{ fontSize: '0.8rem' }}>
              {lendoExportacao
                ? 'Lendo…'
                : exportacao
                  ? `${pecas(exportacao.skus.length)} SKUs lidos.`
                  : 'Sem ela, uso os lotes já importados desta franquia.'}
            </span>
          </div>
        </div>
        <label className="campo-check">
          <input type="checkbox" checked={gtinMarcado} onChange={(e) => setGtin(e.target.checked)} disabled={ocupado} /> Preencher GTIN/EAN com o
          código de barras do Shopify (só a Rowex usa)
        </label>

        <div className="grupo-botoes" style={{ marginTop: '1rem' }}>
          <button type="button" onClick={gerar} disabled={!pronto || ocupado || lendoExportacao}>
            {progresso ?? 'Gerar planilhas'}
          </button>
        </div>
      </section>

      {erro && <Lista titulo={erro.titulo} itens={erro.itens} />}

      {res && (
        <section className="cartao">
          <h3 style={{ marginTop: 0 }}>
            Pronto — {res.nome} <span className="marca marca-ok">ok</span>
          </h3>
          <p className="fraco" style={{ marginTop: 0 }}>
            {res.notas.length} {res.notas.length === 1 ? 'nota' : 'notas'} ({res.notas.map((n) => n.numero).join(', ')}), {pecas(res.r.pecas)} peças.
            Markup vestuário {brl(res.mv, 2)}, acessórios {brl(res.ma, 2)}
            {res.gtin ? ', com GTIN' : ''}. Os arquivos já foram baixados.
          </p>
          <Tabela
            cabecalho={['Arquivo', 'Conteúdo', 'Linhas', '']}
            numericas={[2]}
            linhas={res.geracao.arquivos.map((a) => [
              a.nome,
              a.rotulo,
              a.linhas ?? '—',
              <button key="b" type="button" className="secundario pequeno" onClick={() => baixar(a)}>
                Baixar
              </button>,
            ])}
          />
          <div className="grupo-botoes" style={{ marginTop: '0.5rem' }}>
            {res.geracao.historico?.id && (
              <button type="button" className={importado ? 'secundario' : undefined} onClick={() => marcarImportado(res.geracao.historico.id, !importado)}>
                {importado ? 'Desmarcar importado' : 'Marquei como importado na Olist'}
              </button>
            )}
          </div>
          {res.geracao.historico?.erro && (
            <p className="fraco">
              O lote não foi guardado no histórico
              {res.geracao.historico.semTabela ? ' (falta rodar supabase/importacoes-produtos.sql)' : `: ${res.geracao.historico.erro}`}.
            </p>
          )}
          <Lista titulo="Decidido automaticamente" itens={res.automaticas} />
          <Lista titulo="Confira" itens={[...res.avisos, ...avisosDoLote(res.r)]} />
          <div className="aviso aviso-ok">
            <strong>Como importar na Olist da franquia</strong>
            <ul>
              <li>
                Ferramentas → Importação de produtos, <strong>como atualização</strong>, uma planilha por vez.
              </li>
              <li>Na pré-visualização: tudo em &quot;atualizados&quot; ou &quot;novos&quot;, nada em &quot;com erros&quot;.</li>
              <li>A planilha de inventário (se saiu) vai em Estoque → Inventário → Importar por planilha, depois dos produtos.</li>
              <li>
                <strong>Nunca apague produtos para recadastrar.</strong> Depois, clique em &quot;Marquei como importado na Olist&quot;.
              </li>
            </ul>
          </div>
        </section>
      )}

      <Historico historico={historico} marcarImportado={marcarImportado} baixarRelatorio={baixarRelatorio} />
    </>
  );
}

/** O que a revisão mostrava, em uma linha cada; o detalhe está no relatório. */
function avisosDoLote(r) {
  const out = [];
  if (r.precosSemShopify.length) out.push(`${r.precosSemShopify.length} SKU(s) sem preço no Shopify: ${r.precosSemShopify.map((p) => `${p.sku} (${p.origem})`).join(', ')}.`);
  if (r.brindes.length) out.push(`Possível brinde distorcendo o custo médio: ${r.brindes.map((b) => `${b.sku} na NF ${b.nota} a R$ ${brl(b.vun)}`).join(', ')}.`);
  if (r.liquidacao.length) out.push(`Preço quase igual ao custo (liquidação?): ${r.liquidacao.map((l) => l.sku).join(', ')}.`);
  if (r.inventarioSemEstoque) out.push('A exportação não trouxe o estoque: o inventário saiu só com a entrada do lote.');
  if (r.categoriaRevisar.length) out.push(`${r.categoriaRevisar.length} modelo(s) com categoria pelo NCM ou pelo padrão: confira no relatório.`);
  if (r.ncmDivergente.length) out.push(`${r.ncmDivergente.length} NCM divergente(s) (para o fiscal; mantido o da nota).`);
  if (r.corrigidos.length) out.push(`${r.corrigidos.length} SKU(s) corrigido(s) (ver relatório).`);
  const cats = Object.keys(r.porCategoria);
  if (cats.length) out.push(`Planilhas: ${cats.map((c) => `${NOME_CAT[c]} ${r.porCategoria[c].linhas.length} linhas`).join(', ')}.`);
  return out;
}

function Historico({ historico, marcarImportado, baixarRelatorio }) {
  if (!historico) return null;
  if (historico.semTabela) {
    return (
      <p className="fraco">
        Histórico desligado: falta rodar <code>supabase/importacoes-produtos.sql</code> no Supabase.
      </p>
    );
  }
  if (!historico.lotes?.length) return null;
  return (
    <section className="cartao">
      <h3 style={{ marginTop: 0 }}>Lotes gerados</h3>
      <Tabela
        cabecalho={['Data', 'Franquia', 'NFs', 'Peças', 'Por', 'Situação', '']}
        numericas={[3]}
        linhas={historico.lotes.map((l) => [
          dataBr(l.criado_em),
          `${l.franquia_nome ?? ''} ${digitos(l.franquia_cnpj)}`,
          (l.notas ?? []).join(', '),
          l.resumo?.pecas != null ? pecas(l.resumo.pecas) : '—',
          l.criado_por ?? '—',
          l.status === 'importado_olist' ? <span className="marca marca-ok">importado na Olist</span> : <span className="marca">gerado</span>,
          <span key="a" className="grupo-botoes">
            <button type="button" className="link" onClick={() => baixarRelatorio(l.id)}>
              relatório
            </button>
            <button type="button" className="link" onClick={() => marcarImportado(l.id, l.status !== 'importado_olist')}>
              {l.status === 'importado_olist' ? 'desmarcar' : 'marcar importado'}
            </button>
          </span>,
        ])}
      />
    </section>
  );
}

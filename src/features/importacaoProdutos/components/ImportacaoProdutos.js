// /pedidos/importacao-produtos — NF-e de venda da Rowa para uma franquia →
// planilhas de importação de produtos da Olist da franquia (uma por
// categoria: vestuário e acessórios), mais a de inventário e o relatório.
//
// Passo a passo na mesma tela; cada passo só abre quando o anterior está ok:
//   1. notas: pelo cliente (escolhido no cadastro de franqueados ou por CNPJ,
//      as notas que a matriz já emitiu para ele são lidas do Tiny) ou por
//      arquivos (XML de preferência; PDF da DANFE também) → extrai e confere;
//   2. categorias dos modelos (vestuário x acessórios);
//   3. markup de cada categoria em cada nota, CONFIRMADO pela pessoa (é ele
//      que pega erro de faturamento: nunca é deduzido do valor da nota);
//   4. o que a conta Olist da franquia já tem (exportação de produtos);
//   5. preços no Shopify;
//   6. revisão (preço fora do markup, notas duplicadas, conflitos de SKU…);
//   7. geração dos arquivos e, depois de importar, "marquei como importado".
// A lógica fica em src/lib/franquias-olist; esta tela só junta as respostas.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CATS, NOME_CAT } from '@/lib/franquias-olist/categoria';
import { existentesDeLinhas, juntarExistentes } from '@/lib/franquias-olist/existentes';
import { brl, descontoDoMarkupPct, digitos, fmtNcm, lerMarkupOuDesconto } from '@/lib/franquias-olist/util';
import { previaCategorias, validarNotas } from '@/lib/franquias-olist/validacao';
import { ClienteTiny } from './ClienteTiny';

const MARKUP_ACESSORIO_PADRAO = 2.0;
const MARKUP_VESTUARIO_PADRAO = 2.2;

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

function baixar(arquivo) {
  const bytes = Uint8Array.from(atob(arquivo.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: arquivo.tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = arquivo.nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Passo({ n, titulo, ok, children, aberto = true }) {
  return (
    <section className="cartao" style={aberto ? undefined : { opacity: 0.55 }}>
      <h3 style={{ marginTop: 0 }}>
        {n}. {titulo} {ok && <span className="marca marca-ok">ok</span>}
      </h3>
      {aberto ? children : <p className="fraco">Complete o passo anterior.</p>}
    </section>
  );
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
  // 1. notas
  const [origem, setOrigem] = useState('cliente'); // 'cliente' (Tiny) | 'arquivos'
  const [arquivos, setArquivos] = useState([]);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState(null);
  const [extraido, setExtraido] = useState(null); // { notas, validacao, previa, lotesAnteriores, historicoDisponivel }
  const [removidas, setRemovidas] = useState([]); // números de NF tirados do lote
  const [nomeFranquia, setNomeFranquia] = useState('');
  const [gtin, setGtin] = useState(false);
  // 2. categorias
  const [forcadas, setForcadas] = useState({});
  // 3. markups
  const [markups, setMarkups] = useState({}); // numero → { vestuario: texto, acessorios: texto }
  const [confirmados, setConfirmados] = useState({}); // numero → bool
  // 4. existentes
  const [temProdutos, setTemProdutos] = useState(null); // 'sim' | 'nao'
  const [exportacao, setExportacao] = useState(null);
  const [lendoExportacao, setLendoExportacao] = useState(false);
  const [lotesUsados, setLotesUsados] = useState({}); // id → existentes
  // 5. Shopify
  const [shopify, setShopify] = useState({ estado: 'parado', dados: null, erro: null, semShopify: false, info: null });
  // 6. revisão
  const [resultado, setResultado] = useState(null);
  const [montando, setMontando] = useState(false);
  const [decisoes, setDecisoes] = useState({ ignorarNoCusto: [], usarSkuExistente: {}, duplicadasAceitas: false, divergenciasAceitas: false });
  // 7. geração
  const [geracao, setGeracao] = useState(null);
  const [gerando, setGerando] = useState(false);
  const [importado, setImportado] = useState(false);
  // histórico
  const [historico, setHistorico] = useState(null);
  const inputArquivos = useRef(null);

  useEffect(() => {
    chamar('/api/importacao-produtos/historico')
      .then(setHistorico)
      .catch(() => setHistorico({ lotes: [], erro: true }));
  }, [geracao, importado]);

  const notas = useMemo(
    () => (extraido?.notas ?? []).filter((n) => !removidas.includes(n.numero)),
    [extraido, removidas]
  );
  const previa = useMemo(() => (notas.length ? previaCategorias(notas, forcadas) : null), [notas, forcadas]);
  const franquia = extraido?.validacao?.franquia ?? null;
  // Refeita aqui porque a pessoa pode tirar notas do lote; os erros de
  // leitura de arquivo só o servidor conhece.
  const validacao = useMemo(() => {
    if (!extraido) return null;
    const local = validarNotas(notas, franquia ? [franquia] : []);
    const leitura = extraido.validacao.bloqueios.filter((b) => b.startsWith('Não deu para ler'));
    return { ...local, bloqueios: [...leitura, ...local.bloqueios], franquia: local.franquia ?? franquia };
  }, [extraido, notas, franquia]);
  const destinatario = validacao?.destinatario ?? null;
  const passo1Ok = !!validacao && !validacao.bloqueios.length && notas.length > 0 && !!nomeFranquia.trim();

  // markup confirmado de cada nota (só das categorias que existem nela)
  const markupsNumericos = useMemo(() => {
    const out = {};
    for (const n of previa?.porNota ?? []) {
      out[n.numero] = {};
      for (const c of Object.keys(n.categorias)) out[n.numero][c] = lerMarkupOuDesconto(markups[n.numero]?.[c]);
    }
    return out;
  }, [previa, markups]);
  const passo3Ok =
    passo1Ok &&
    (previa?.porNota ?? []).every(
      (n) => confirmados[n.numero] && Object.keys(n.categorias).every((c) => markupsNumericos[n.numero]?.[c] > 0)
    );

  const existentes = useMemo(() => {
    const lista = [exportacao, ...Object.values(lotesUsados)].filter(Boolean);
    return lista.length ? juntarExistentes(lista) : null;
  }, [exportacao, lotesUsados]);
  const passo4Ok = passo3Ok && (temProdutos === 'nao' || (temProdutos === 'sim' && !!existentes));
  const passo5Ok = passo4Ok && (!!shopify.dados || shopify.semShopify);

  const corpoMontagem = useMemo(
    () => ({
      notas: notas.map((n) => ({ ...n, markups: markupsNumericos[n.numero] ?? {} })),
      shopify: shopify.semShopify ? {} : shopify.dados ?? {},
      existentes: temProdutos === 'sim' ? existentes : null,
      categoriasForcadas: forcadas,
      decisoes,
      opcoes: { gtin },
    }),
    [notas, markupsNumericos, shopify, temProdutos, existentes, forcadas, decisoes, gtin]
  );

  // Monta de novo a cada mudança (com uma pequena espera), já no passo 6.
  useEffect(() => {
    if (!passo5Ok) {
      setResultado(null);
      return undefined;
    }
    let cancelado = false;
    const t = setTimeout(async () => {
      setMontando(true);
      try {
        const { resultado: r } = await postJson('/api/importacao-produtos/montar', corpoMontagem);
        if (!cancelado) {
          setResultado(r);
          setErro(null);
        }
      } catch (e) {
        if (!cancelado) setErro(e.message);
      } finally {
        if (!cancelado) setMontando(false);
      }
    }, 300);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
  }, [passo5Ok, corpoMontagem]);

  // Qualquer mudança depois de gerar invalida os arquivos.
  useEffect(() => {
    setGeracao(null);
    setImportado(false);
  }, [corpoMontagem]);

  function recomecar() {
    setExtraido(null);
    setRemovidas([]);
    setForcadas({});
    setMarkups({});
    setConfirmados({});
    setTemProdutos(null);
    setExportacao(null);
    setLotesUsados({});
    setShopify({ estado: 'parado', dados: null, erro: null, semShopify: false, info: null });
    setResultado(null);
    setDecisoes({ ignorarNoCusto: [], usarSkuExistente: {}, duplicadasAceitas: false, divergenciasAceitas: false });
    setGeracao(null);
    setImportado(false);
    setErro(null);
  }

  async function lerNotas(e) {
    e.preventDefault();
    if (!arquivos.length) return;
    recomecar();
    setLendo(true);
    try {
      const form = new FormData();
      arquivos.forEach((a) => form.append('arquivos', a));
      aplicarExtracao(await chamar('/api/importacao-produtos/extrair', { method: 'POST', body: form }));
    } catch (e2) {
      setErro(e2.message);
    } finally {
      setLendo(false);
    }
  }

  /** Resposta de /extrair (por arquivos ou pelas notas do Tiny) → passo 1. */
  function aplicarExtracao(r) {
    setExtraido(r);
    const f = r.validacao.franquia;
    const nome = f?.apelido || f?.razao_social || r.validacao.destinatario?.nome || '';
    setNomeFranquia(nome);
    setGtin(/rowex/i.test(`${f?.apelido ?? ''} ${f?.razao_social ?? ''} ${r.validacao.destinatario?.nome ?? ''}`) || !!f?.preencher_gtin);
    const mv = f?.markup || MARKUP_VESTUARIO_PADRAO;
    const ma = f?.markup_acessorios || MARKUP_ACESSORIO_PADRAO;
    const iniciais = {};
    for (const n of r.notas) iniciais[n.numero] = { vestuario: brl(mv, 2), acessorios: brl(ma, 2) };
    setMarkups(iniciais);
  }

  /** Notas já lidas do Tiny (ClienteTiny) → mesma validação dos arquivos. */
  async function lerNotasDoTiny({ notas: lidas, falhas }) {
    recomecar();
    setLendo(true);
    try {
      aplicarExtracao(await postJson('/api/importacao-produtos/extrair', { notas: lidas, falhas }));
    } catch (e) {
      setErro(e.message);
    } finally {
      setLendo(false);
    }
  }

  async function lerExportacao(lista) {
    if (!lista.length) return;
    setLendoExportacao(true);
    setErro(null);
    try {
      const form = new FormData();
      [...lista].forEach((a) => form.append('arquivos', a));
      const { existentes: ex } = await chamar('/api/importacao-produtos/existentes', { method: 'POST', body: form });
      setExportacao(ex);
    } catch (e) {
      setErro(e.message);
    } finally {
      setLendoExportacao(false);
    }
  }

  async function alternarLote(lote) {
    if (lotesUsados[lote.id]) {
      const { [lote.id]: _, ...resto } = lotesUsados;
      setLotesUsados(resto);
      return;
    }
    try {
      const { lote: completo } = await chamar(`/api/importacao-produtos/historico/${lote.id}`);
      setLotesUsados((atual) => ({ ...atual, [lote.id]: existentesDeLinhas(completo.linhas, `lote de ${dataBr(lote.criado_em)}`) }));
    } catch (e) {
      setErro(e.message);
    }
  }

  async function consultarShopify() {
    setShopify((s) => ({ ...s, estado: 'rodando', erro: null }));
    try {
      const r = await postJson('/api/importacao-produtos/shopify', { notas });
      setShopify({ estado: 'fim', dados: r.shopify, erro: null, semShopify: false, info: r });
    } catch (e) {
      setShopify({ estado: 'erro', dados: null, erro: e.message, semShopify: false, info: null });
    }
  }

  async function gerar() {
    setGerando(true);
    setErro(null);
    try {
      const r = await postJson('/api/importacao-produtos/gerar', {
        ...corpoMontagem,
        franquia: { cnpj: destinatario?.cnpj, nome: nomeFranquia.trim() },
      });
      setGeracao(r);
    } catch (e) {
      setErro(e.message);
    } finally {
      setGerando(false);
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
      setErro(e.message);
    }
  }

  async function baixarRelatorio(id) {
    try {
      const { lote } = await chamar(`/api/importacao-produtos/historico/${id}`);
      baixar({
        nome: `relatorio_${lote.franquia_nome ?? lote.franquia_cnpj}_${(lote.notas ?? []).join('-')}.md`,
        tipo: 'text/markdown',
        base64: btoa(unescape(encodeURIComponent(lote.relatorio_md ?? ''))),
      });
    } catch (e) {
      setErro(e.message);
    }
  }

  const decidir = (parcial) => setDecisoes((d) => ({ ...d, ...parcial }));
  const r = resultado;
  const pendencias = r
    ? [
        ...r.bloqueios,
        ...(r.duplicadas.length && !decisoes.duplicadasAceitas ? ['Notas que parecem a mesma venda: tire uma delas ou confirme que são vendas diferentes.'] : []),
        ...(r.divergencias.length && !decisoes.divergenciasAceitas ? ['Preços que não bateram com o markup: corrija o markup da nota, tire a nota ou confirme que segue assim.'] : []),
      ]
    : [];
  const temPdf = arquivos.some((a) => /\.pdf$/i.test(a.name));

  return (
    <>
      <div className="cabecalho-pagina">
        <h2>Importação de produtos para franquia</h2>
      </div>
      <p className="fraco" style={{ marginTop: 0 }}>
        Transforma as notas de venda da Rowa para uma franquia nas planilhas que a Olist da franquia importa como atualização de produtos:
        uma planilha por categoria (vestuário e acessórios), com o preço de venda do Shopify, o custo da nota, o estoque, o NCM e a origem.
        Nada é gravado na Olist nem no Shopify.
      </p>

      {erro && <Lista titulo="Erro" itens={[erro]} />}

      {/* 1 ---------------------------------------------------------------- */}
      <Passo n={1} titulo="Notas da franquia" ok={passo1Ok}>
        <div className="grupo-botoes" style={{ marginBottom: '0.75rem' }}>
          <button type="button" className={origem === 'cliente' ? undefined : 'secundario'} onClick={() => setOrigem('cliente')}>
            Pelo cliente (notas no Tiny)
          </button>
          <button type="button" className={origem === 'arquivos' ? undefined : 'secundario'} onClick={() => setOrigem('arquivos')}>
            Enviar arquivos
          </button>
        </div>
        {origem === 'cliente' ? (
          <ClienteTiny ocupado={lendo} onLidas={lerNotasDoTiny} onRecomecar={extraido ? recomecar : null} />
        ) : (
        <form onSubmit={lerNotas}>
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
              />
            </div>
          </div>
          {temPdf && (
            <p className="fraco" style={{ color: 'var(--laranja)' }}>
              Prefira o XML: o PDF quebra SKUs longos em duas linhas. Com PDF dá para seguir, mas confira os SKUs corrigidos na revisão.
            </p>
          )}
          <div className="grupo-botoes" style={{ marginTop: '0.75rem' }}>
            <button type="submit" disabled={!arquivos.length || lendo}>
              {lendo ? 'Lendo…' : `Ler ${arquivos.length || ''} ${arquivos.length === 1 ? 'nota' : 'notas'}`}
            </button>
            {extraido && (
              <button type="button" className="secundario" onClick={recomecar}>
                Recomeçar
              </button>
            )}
          </div>
        </form>
        )}

        {extraido && (
          <>
            <Lista titulo="Não dá para seguir" itens={validacao.bloqueios} />
            <Lista titulo="Confira" itens={extraido.validacao.avisos} />
            <Tabela
              cabecalho={['NF', 'Fonte', 'Emissão', 'Itens', 'Peças', 'Soma dos itens', 'Total dos produtos', 'Confere', '']}
              numericas={[3, 4, 5, 6]}
              linhas={extraido.notas.map((n) => {
                const ok = n.valor_total_produtos !== null && Math.abs(n.soma_itens - n.valor_total_produtos) <= 0.05;
                const fora = removidas.includes(n.numero);
                return [
                  fora ? <s>{n.numero}</s> : n.numero,
                  n.fonte.toUpperCase(),
                  n.emissao ? new Date(n.emissao).toLocaleDateString('pt-BR') : '—',
                  n.itens.length,
                  pecas(n.itens.reduce((s, i) => s + (i.quantidade || 0), 0)),
                  brl(n.soma_itens),
                  n.valor_total_produtos === null ? 'não lido' : brl(n.valor_total_produtos),
                  <span key="c" className={`marca ${ok ? 'marca-ok' : 'marca-erro'}`}>{ok ? 'sim' : 'NÃO'}</span>,
                  <button
                    key="b"
                    type="button"
                    className="link"
                    onClick={() => setRemovidas((x) => (fora ? x.filter((y) => y !== n.numero) : [...x, n.numero]))}
                  >
                    {fora ? 'devolver ao lote' : 'tirar do lote'}
                  </button>,
                ];
              })}
            />
            {destinatario && (
              <div className="campos" style={{ marginTop: '0.75rem' }}>
                <div>
                  <label>Destinatário</label>
                  <div>
                    {destinatario.nome || '—'} <span className="fraco">{destinatario.cnpj}</span>{' '}
                    {validacao.franquia ? (
                      <span className="marca marca-franquia">franquia cadastrada</span>
                    ) : (
                      <span className="marca marca-erro">
                        fora do cadastro — <a href="/pedidos/clientes">cadastrar</a>
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <label htmlFor="nome-franquia">Nome da franquia (vai no nome dos arquivos)</label>
                  <input id="nome-franquia" value={nomeFranquia} onChange={(e) => setNomeFranquia(e.target.value)} />
                </div>
                <label className="campo-check">
                  <input type="checkbox" checked={gtin} onChange={(e) => setGtin(e.target.checked)} /> Preencher GTIN/EAN com o código de
                  barras do Shopify (só a Rowex usa)
                </label>
              </div>
            )}
          </>
        )}
      </Passo>

      {/* 2 ---------------------------------------------------------------- */}
      <Passo n={2} titulo="Categorias" ok={passo1Ok} aberto={passo1Ok}>
        {previa && (
          <>
            <p className="fraco" style={{ marginTop: 0 }}>
              A categoria vem do nome do modelo, não do NCM (a Faixa de Cabelo e a Bolsa saem com NCM de roupa). O modelo inteiro vai para
              uma categoria só, e cada categoria sai numa planilha.
            </p>
            <Tabela
              cabecalho={['NF', ...CATS.flatMap((c) => [`${NOME_CAT[c]}: modelos`, 'peças', 'R$'])]}
              numericas={[1, 2, 3, 4, 5, 6]}
              linhas={previa.porNota.map((n) => [
                n.numero,
                ...CATS.flatMap((c) => {
                  const x = n.categorias[c];
                  return x ? [x.modelos, pecas(x.pecas), brl(x.valor)] : ['–', '–', '–'];
                }),
              ])}
            />
            <details style={{ marginTop: '0.75rem' }} open={previa.duvidas.length > 0}>
              <summary>
                {previa.duvidas.length
                  ? `${previa.duvidas.length} modelo(s) com categoria pelo NCM ou pelo padrão: confirme`
                  : `Mudar a categoria de algum modelo (${previa.modelos.length} modelos)`}
              </summary>
              <Tabela
                cabecalho={['Modelo', 'NCM', 'Categoria por', 'Categoria']}
                linhas={[...previa.duvidas, ...previa.modelos.filter((m) => !previa.duvidas.some((d) => d.modelo === m.modelo))].map((m) => [
                  m.modelo,
                  fmtNcm(m.ncm),
                  m.motivo === 'indefinido' ? <span className="marca marca-erro">padrão</span> : m.motivo,
                  <select
                    key="s"
                    value={forcadas[m.modelo] ?? m.categoria}
                    onChange={(e) => setForcadas((f) => ({ ...f, [m.modelo]: e.target.value }))}
                  >
                    {CATS.map((c) => (
                      <option key={c} value={c}>
                        {NOME_CAT[c]}
                      </option>
                    ))}
                  </select>,
                ])}
              />
            </details>
          </>
        )}
      </Passo>

      {/* 3 ---------------------------------------------------------------- */}
      <Passo n={3} titulo="Markup de cada nota (confirmação obrigatória)" ok={passo3Ok} aberto={passo1Ok}>
        <p className="fraco" style={{ marginTop: 0 }}>
          Confirme o markup de cada categoria em cada nota, como foi combinado com a franquia. Ele confere o faturamento: nunca é deduzido do
          valor da nota. Aceita o fator (2,2) ou o desconto (54,54%). O valor pré-preenchido vem do cadastro da franquia.
        </p>
        {(previa?.porNota ?? []).map((n) => (
          <div key={n.numero} className="secao-form" style={{ marginBottom: '0.75rem' }}>
            <div className="campos">
              <div>
                <label>NF</label>
                <div className="forte">{n.numero}</div>
              </div>
              {Object.keys(n.categorias).map((c) => {
                const valor = markupsNumericos[n.numero]?.[c];
                return (
                  <div key={c}>
                    <label htmlFor={`mk-${n.numero}-${c}`}>
                      Markup {NOME_CAT[c].toLowerCase()} ({pecas(n.categorias[c].pecas)} peças)
                    </label>
                    <input
                      id={`mk-${n.numero}-${c}`}
                      value={markups[n.numero]?.[c] ?? ''}
                      aria-invalid={!valor}
                      onChange={(e) => {
                        setMarkups((m) => ({ ...m, [n.numero]: { ...m[n.numero], [c]: e.target.value } }));
                        setConfirmados((x) => ({ ...x, [n.numero]: false }));
                      }}
                    />
                    <span className="fraco" style={{ fontSize: '0.8rem' }}>
                      {valor ? `= markup ${fmtMarkup(valor)}` : 'valor inválido'}
                    </span>
                  </div>
                );
              })}
              <label className="campo-check">
                <input
                  type="checkbox"
                  checked={!!confirmados[n.numero]}
                  onChange={(e) => setConfirmados((x) => ({ ...x, [n.numero]: e.target.checked }))}
                />
                Confirmo o markup desta nota
              </label>
            </div>
          </div>
        ))}
      </Passo>

      {/* 4 ---------------------------------------------------------------- */}
      <Passo n={4} titulo="Produtos que a conta Olist da franquia já tem" ok={passo4Ok} aberto={passo3Ok}>
        <p className="fraco" style={{ marginTop: 0 }}>
          Sem isso, o sistema pode criar pai duplicado ou causar o erro &quot;Variações iguais para o mesmo pai&quot; na Olist, e não sabe o estoque
          atual dos SKUs que já existem.
        </p>
        <div className="grupo-botoes">
          <label className="campo-check" style={{ marginTop: 0 }}>
            <input type="radio" name="tem-produtos" checked={temProdutos === 'nao'} onChange={() => setTemProdutos('nao')} />
            A conta ainda não tem produtos (primeiro lote)
          </label>
          <label className="campo-check" style={{ marginTop: 0 }}>
            <input type="radio" name="tem-produtos" checked={temProdutos === 'sim'} onChange={() => setTemProdutos('sim')} />
            A conta já tem produtos
          </label>
        </div>
        {temProdutos === 'sim' && (
          <div style={{ marginTop: '0.75rem' }}>
            <label htmlFor="exportacao">
              Exportação de produtos da conta Olist da franquia (Cadastros → Produtos → Exportar, .xls). Use uma exportação de hoje.
            </label>
            <input id="exportacao" type="file" multiple accept=".xls,.xlsx" onChange={(e) => lerExportacao(e.target.files)} />
            {lendoExportacao && <p className="fraco">Lendo…</p>}
            {exportacao && (
              <p className="fraco">
                {pecas(exportacao.skus.length)} SKUs lidos de {exportacao.arquivos.join(', ')}.{' '}
                {exportacao.avisos.join(' ')}
              </p>
            )}
            {extraido?.lotesAnteriores?.length > 0 && (
              <div style={{ marginTop: '0.5rem' }}>
                <label>Ou, sem a exportação, os lotes desta franquia já marcados como importados:</label>
                {extraido.lotesAnteriores.map((l) => (
                  <label key={l.id} className="campo-check">
                    <input type="checkbox" checked={!!lotesUsados[l.id]} onChange={() => alternarLote(l)} />
                    {dataBr(l.criado_em)} — NF {l.notas.join(', ')}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </Passo>

      {/* 5 ---------------------------------------------------------------- */}
      <Passo n={5} titulo="Preços no Shopify" ok={passo5Ok} aberto={passo4Ok}>
        <p className="fraco" style={{ marginTop: 0 }}>
          O preço de venda vem do Shopify da Rowa; o markup só confere. É também o Shopify que decide a forma certa de cada SKU (com ou sem
          espaço).
        </p>
        <div className="grupo-botoes">
          <button type="button" onClick={consultarShopify} disabled={shopify.estado === 'rodando'}>
            {shopify.estado === 'rodando' ? 'Consultando…' : shopify.dados ? 'Consultar de novo' : 'Consultar o Shopify'}
          </button>
        </div>
        {shopify.info && (
          <p className="fraco">
            {pecas(Object.keys(shopify.dados).length)} variantes achadas para {pecas(shopify.info.candidatos)} formas de SKU (
            {shopify.info.consultas} consulta(s)).
          </p>
        )}
        {shopify.erro && (
          <>
            <Lista titulo="O Shopify falhou" itens={[shopify.erro]} />
            <label className="campo-check">
              <input
                type="checkbox"
                checked={shopify.semShopify}
                onChange={(e) => setShopify((s) => ({ ...s, semShopify: e.target.checked }))}
              />
              Seguir sem o Shopify: o preço sai calculado pelo markup e todos os itens vão para revisão
            </label>
          </>
        )}
      </Passo>

      {/* 6 ---------------------------------------------------------------- */}
      <Passo n={6} titulo="Revisão" ok={!!r && !pendencias.length} aberto={passo5Ok}>
        {montando && <p className="fraco">Montando…</p>}
        {r && <Revisao r={r} decisoes={decisoes} decidir={decidir} removerNota={(nf) => setRemovidas((x) => [...x, nf])} />}
      </Passo>

      {/* 7 ---------------------------------------------------------------- */}
      <Passo n={7} titulo="Gerar as planilhas" ok={!!geracao} aberto={!!r}>
        <Lista titulo="Antes de gerar" itens={pendencias} />
        <div className="grupo-botoes">
          <button type="button" onClick={gerar} disabled={!r || pendencias.length > 0 || gerando || montando}>
            {gerando ? 'Gerando…' : 'Gerar planilhas'}
          </button>
        </div>
        {geracao && (
          <>
            <Tabela
              cabecalho={['Arquivo', 'Conteúdo', 'Linhas', '']}
              numericas={[2]}
              linhas={geracao.arquivos.map((a) => [
                a.nome,
                a.rotulo,
                a.linhas ?? '—',
                <button key="b" type="button" className="secundario pequeno" onClick={() => baixar(a)}>
                  Baixar
                </button>,
              ])}
            />
            <div className="grupo-botoes" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secundario" onClick={() => geracao.arquivos.forEach((a, i) => setTimeout(() => baixar(a), i * 400))}>
                Baixar todos
              </button>
              {geracao.historico?.id && (
                <button type="button" className={importado ? 'secundario' : undefined} onClick={() => marcarImportado(geracao.historico.id, !importado)}>
                  {importado ? 'Desmarcar importado' : 'Marquei como importado na Olist'}
                </button>
              )}
            </div>
            {geracao.historico?.erro && (
              <p className="fraco">
                O lote não foi guardado no histórico
                {geracao.historico.semTabela ? ' (falta rodar supabase/importacoes-produtos.sql)' : `: ${geracao.historico.erro}`}. Os arquivos acima
                valem do mesmo jeito.
              </p>
            )}
            <div className="aviso aviso-ok">
              <strong>Como importar na Olist da franquia</strong>
              <ul>
                <li>
                  Ferramentas → Importação de produtos, <strong>como atualização</strong>, uma planilha por vez.
                </li>
                <li>Na pré-visualização: tudo em &quot;atualizados&quot; ou &quot;novos&quot;, nada em &quot;com erros&quot;.</li>
                <li>A planilha de inventário (se saiu) vai em Estoque → Inventário → Importar por planilha, depois dos produtos.</li>
                <li>
                  <strong>Nunca apague produtos para recadastrar.</strong>
                </li>
              </ul>
            </div>
          </>
        )}
      </Passo>

      <Historico historico={historico} marcarImportado={marcarImportado} baixarRelatorio={baixarRelatorio} />
    </>
  );
}

function Revisao({ r, decisoes, decidir, removerNota }) {
  const catCount = Object.keys(r.porCategoria).length;
  return (
    <>
      <Lista titulo="Bloqueia a geração" itens={r.bloqueios} />

      <h4>Notas</h4>
      <Tabela
        cabecalho={['NF', 'Markup', 'Itens', 'Peças', 'Soma', 'Total', 'Confere']}
        numericas={[2, 3, 4, 5]}
        linhas={r.resumoNotas.map((n) => [
          n.numero,
          Object.entries(n.markups)
            .filter(([, v]) => v)
            .map(([c, v]) => `${NOME_CAT[c]} ${brl(v, 2)}`)
            .join(' · '),
          n.itens,
          pecas(n.pecas),
          brl(n.soma),
          n.total === null ? '—' : brl(n.total),
          n.confere === false ? <span className="marca marca-erro">NÃO</span> : 'sim',
        ])}
      />

      <h4>Planilhas que serão geradas</h4>
      <Tabela
        cabecalho={['Categoria', 'Linhas', 'Pais', 'Filhos/simples', 'Peças', 'Custo total']}
        numericas={[1, 2, 3, 4, 5]}
        linhas={Object.entries(r.porCategoria).map(([c, v]) => [NOME_CAT[c], v.linhas.length, v.pais, v.filhos, pecas(v.pecas), `R$ ${brl(v.custo)}`])}
      />
      {catCount === 1 && <p className="fraco">O lote só tem uma categoria, então sai uma planilha só.</p>}

      {r.duplicadas.length > 0 && (
        <div className="aviso">
          <strong>Notas que parecem a mesma venda</strong> — mesmos itens, quantidades e valores. O estoque entraria em dobro.
          <ul>
            {r.duplicadas.map(([a, b]) => (
              <li key={`${a}${b}`}>
                NF {a} e NF {b}{' '}
                <button type="button" className="link" onClick={() => removerNota(b)}>
                  tirar a NF {b}
                </button>
              </li>
            ))}
          </ul>
          <label className="campo-check">
            <input type="checkbox" checked={decisoes.duplicadasAceitas} onChange={(e) => decidir({ duplicadasAceitas: e.target.checked })} />
            São vendas diferentes: seguir com todas
          </label>
        </div>
      )}

      {r.variacoesIguais.length > 0 && (
        <div className="aviso">
          <strong>Pais com duas variações iguais</strong> — a Olist recusa (&quot;Variações iguais para o mesmo pai&quot;). Ajuste a descrição no
          Shopify/nota ou a categoria e gere de novo.
          <Tabela
            cabecalho={['Pai', 'Modelo', 'Variação', 'SKUs', 'Título no Shopify']}
            linhas={r.variacoesIguais.map((v) => [v.pai, v.modelo, v.variacao, v.skus.join(', '), v.titulos.filter(Boolean).join(' / ') || '—'])}
          />
        </div>
      )}

      {r.divergencias.length > 0 && (
        <div className="aviso">
          <strong>Preços que não bateram com o markup ({r.divergencias.length})</strong> — custo da nota × markup confirmado ≠ preço do
          Shopify (folga de R$ 1 ou 1%). Corrija o markup da nota no passo 3, tire a nota, ou siga assim.
          <Tabela
            cabecalho={['NF', 'SKU', 'Produto', 'Custo', 'Markup', 'Calculado', 'Shopify', 'Markup real', 'Desconto real']}
            numericas={[3, 4, 5, 6, 7, 8]}
            linhas={r.divergencias.map((d) => [
              d.nota,
              d.sku,
              d.descricao,
              brl(d.custo),
              brl(d.markup, 2),
              brl(d.calculado),
              brl(d.preco),
              d.markupReal ? brl(d.markupReal, 2) : '—',
              `${brl(d.descontoReal)}%`,
            ])}
          />
          <label className="campo-check">
            <input type="checkbox" checked={decisoes.divergenciasAceitas} onChange={(e) => decidir({ divergenciasAceitas: e.target.checked })} />
            Conferi: seguir com o preço do Shopify
          </label>
        </div>
      )}

      {r.conflitos.length > 0 && (
        <div className="aviso">
          <strong>SKUs tirados da planilha: a conta já tem o mesmo SKU com outro espaço</strong> — importar o SKU certo duplicaria a variação.
          Use o SKU da conta ou ajuste à mão na Olist.
          <Tabela
            cabecalho={['SKU certo', 'SKU na Olist', 'Produto', 'Estoque na conta', 'Entrada', 'Custo', 'Preço', '']}
            numericas={[3, 4, 5, 6]}
            linhas={r.conflitos.map((c) => [
              c.sku,
              c.naConta.join(' / '),
              c.descricao,
              c.estoqueConta ?? '—',
              `+${pecas(c.qtd)}`,
              brl(c.custo),
              brl(c.preco),
              <button
                key="b"
                type="button"
                className="secundario pequeno"
                onClick={() => decidir({ usarSkuExistente: { ...decisoes.usarSkuExistente, [c.sku]: c.naConta[0] } })}
              >
                Usar o SKU da conta
              </button>,
            ])}
          />
        </div>
      )}

      {r.brindes.length > 0 && (
        <div className="aviso">
          <strong>Valor unitário muito abaixo do mesmo SKU em outra nota (brinde?)</strong> — distorce o custo médio.
          <ul>
            {r.brindes.map((b) => (
              <li key={b.chave}>
                <label className="campo-check" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={decisoes.ignorarNoCusto.includes(b.chave)}
                    onChange={(e) =>
                      decidir({
                        ignorarNoCusto: e.target.checked
                          ? [...decisoes.ignorarNoCusto, b.chave]
                          : decisoes.ignorarNoCusto.filter((x) => x !== b.chave),
                      })
                    }
                  />
                  {b.sku} na NF {b.nota}: R$ {brl(b.vun)} (outra nota: R$ {brl(b.maior)}) — ignorar no custo médio
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}

      {r.precosSemShopify.length > 0 && (
        <>
          <h4>Sem preço no Shopify ({r.precosSemShopify.length})</h4>
          <Tabela
            cabecalho={['SKU', 'Produto', 'Motivo', 'Preço usado', 'Origem do preço']}
            numericas={[3]}
            linhas={r.precosSemShopify.map((p) => [p.sku, p.descricao, p.motivo, brl(p.preco), p.origem])}
          />
        </>
      )}

      {r.liquidacao.length > 0 && (
        <Lista
          titulo="Preço de venda quase igual ao custo (liquidação no Shopify?)"
          itens={r.liquidacao.map((l) => `${l.sku} ${l.descricao}: preço R$ ${brl(l.preco)}, custo R$ ${brl(l.custo)}`)}
        />
      )}

      {r.inventario.length > 0 && (
        <>
          <h4>SKUs que já existem na conta ({r.inventario.length}) — vão também na planilha de inventário</h4>
          {r.inventarioSemEstoque && (
            <p className="fraco" style={{ color: 'var(--alerta)' }}>
              A exportação não trouxe o estoque: o saldo final saiu só com a entrada do lote. Use uma exportação com a coluna Estoque.
            </p>
          )}
          <Tabela
            cabecalho={['SKU', 'Produto', 'Estoque na conta', 'Entrada', 'Saldo final']}
            numericas={[2, 3, 4]}
            linhas={r.inventario.map((i) => [i.sku, i.descricao, i.estoqueConta ?? '?', `+${pecas(i.quantidade)}`, pecas(i.saldo)])}
          />
        </>
      )}

      {r.corrigidos.length > 0 && (
        <details>
          <summary>SKUs corrigidos ({r.corrigidos.length})</summary>
          <Tabela cabecalho={['Como veio', 'Como ficou', 'NF']} linhas={r.corrigidos.map((c) => [c.bruto, c.final, c.nota])} />
        </details>
      )}

      {r.ncmDivergente.length > 0 && (
        <details>
          <summary>NCM divergente — para o fiscal ({r.ncmDivergente.length})</summary>
          <Tabela cabecalho={['Produto', 'NCMs', 'Onde']} linhas={r.ncmDivergente.map((n) => [n.alvo, n.ncms.join(' x '), n.onde])} />
          <p className="fraco">O sistema mantém o NCM da nota; não corrige.</p>
        </details>
      )}

      {r.categoriaRevisar.length > 0 && (
        <details>
          <summary>Modelos com categoria pelo NCM ou pelo padrão ({r.categoriaRevisar.length})</summary>
          <Tabela
            cabecalho={['Modelo', 'Categoria', 'Por', 'NCM']}
            linhas={r.categoriaRevisar.map((c) => [c.modelo, NOME_CAT[c.categoria], c.motivo, fmtNcm(c.ncm)])}
          />
        </details>
      )}

      <details>
        <summary>Modelos e SKU do pai ({r.resumoGrupos.length})</summary>
        <Tabela
          cabecalho={['Modelo', 'Categoria', 'SKU do pai', 'Origem do pai', 'Variações', 'Peças']}
          numericas={[4, 5]}
          linhas={r.resumoGrupos.map((g) => [g.nome, NOME_CAT[g.categoria], g.pai, g.origemPai, g.variacoes, pecas(g.pecas)])}
        />
      </details>

      <details>
        <summary>Todos os avisos ({r.revisar.length})</summary>
        <ul className="fraco">
          {r.revisar.map((x, i) => (
            <li key={i}>
              <code>{x.alvo}</code>: {x.motivo}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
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

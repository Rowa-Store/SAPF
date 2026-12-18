// Escolha do cliente na importação de produtos: a franquia vem do cadastro
// de clientes franqueados (/api/franquias, com os dados de cada uma) ou de um
// CNPJ digitado; as notas que a matriz já emitiu para ele no Tiny são
// buscadas sozinhas. Vêm marcadas as autorizadas que ainda não entraram em
// lote marcado como importado na Olist. A tela recebe a escolha por
// onSelecao({ cnpj, franquia, notas }) e baixa os XMLs na hora de gerar.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { brl, digitos } from '@/lib/franquias-olist/util';

const dataBr = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR') : '—');
const fmtCnpj = (c) => {
  const d = digitos(c);
  return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d;
};
const nomeDe = (f) => f?.apelido || f?.razao_social || fmtCnpj(f?.cnpj);

async function chamar(url, opcoes) {
  const resposta = await fetch(url, opcoes);
  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(corpo.erro ?? `Falha (${resposta.status})`);
  return corpo;
}

function DadosDaFranquia({ f }) {
  const endereco = [
    [f.logradouro, f.numero].filter(Boolean).join(', '),
    f.complemento,
    f.bairro,
    [f.cidade, f.uf].filter(Boolean).join('/'),
    f.cep,
  ]
    .filter(Boolean)
    .join(' · ');
  const linhas = [
    ['Razão social', f.razao_social],
    ['CNPJ', fmtCnpj(f.cnpj)],
    ['IE', f.ie],
    ['Endereço', endereco],
    ['Contato', [f.contato, f.telefone, f.email].filter(Boolean).join(' · ')],
    ['Markup vestuário', f.markup != null ? brl(f.markup, 2) : 'padrão'],
    ['Markup acessórios', f.markup_acessorios != null ? brl(f.markup_acessorios, 2) : 'padrão'],
    ['Transportadora', f.transportadora?.nome ?? 'Correios'],
    ['Observações', f.observacoes],
  ].filter(([, v]) => v);
  return (
    <div className="campos" style={{ marginTop: '0.75rem' }}>
      {linhas.map(([rotulo, valor]) => (
        <div key={rotulo}>
          <label>{rotulo}</label>
          <div>{valor}</div>
        </div>
      ))}
      {f.ativo === false && (
        <div>
          <span className="marca marca-erro">cadastro inativo</span>
        </div>
      )}
    </div>
  );
}

export function ClienteTiny({ ocupado, onSelecao }) {
  const [franquias, setFranquias] = useState(null);
  const [erroCadastro, setErroCadastro] = useState(null);
  const [cnpj, setCnpj] = useState('');
  const [desde, setDesde] = useState('');
  const [ate, setAte] = useState('');
  const [busca, setBusca] = useState({ estado: 'parado', notas: [], erro: null, historicoDisponivel: true });
  const [marcadas, setMarcadas] = useState([]);

  useEffect(() => {
    chamar('/api/franquias')
      .then((r) => setFranquias(r.franquias ?? []))
      .catch((e) => {
        setFranquias([]);
        setErroCadastro(e.message);
      });
  }, []);

  const ordenadas = useMemo(
    () =>
      [...(franquias ?? [])].sort(
        (a, b) => (b.ativo !== false) - (a.ativo !== false) || nomeDe(a).localeCompare(nomeDe(b), 'pt-BR')
      ),
    [franquias]
  );
  const alvo = digitos(cnpj);
  const franquia = useMemo(() => (franquias ?? []).find((f) => digitos(f.cnpj) === alvo) ?? null, [franquias, alvo]);
  const cnpjOk = alvo.length === 14 || alvo.length === 11;

  // Cliente ou período mudou: busca as notas de novo (com uma pequena espera,
  // para não buscar a cada dígito).
  useEffect(() => {
    setMarcadas([]);
    if (!cnpjOk) {
      setBusca({ estado: 'parado', notas: [], erro: null, historicoDisponivel: true });
      return undefined;
    }
    let cancelado = false;
    setBusca({ estado: 'buscando', notas: [], erro: null, historicoDisponivel: true });
    const t = setTimeout(async () => {
      try {
        const q = new URLSearchParams({ cnpj: alvo });
        if (desde) q.set('desde', desde);
        if (ate) q.set('ate', ate);
        const r = await chamar(`/api/importacao-produtos/notas-cliente?${q}`);
        if (cancelado) return;
        setBusca({ estado: 'fim', notas: r.notas, erro: null, historicoDisponivel: r.historicoDisponivel });
        setMarcadas(r.selecionadas);
      } catch (e) {
        if (!cancelado) setBusca({ estado: 'erro', notas: [], erro: e.message, historicoDisponivel: true });
      }
    }, 400);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
  }, [alvo, cnpjOk, desde, ate]);

  const escolhidas = useMemo(() => busca.notas.filter((n) => marcadas.includes(n.id)), [busca.notas, marcadas]);
  useEffect(() => {
    onSelecao({ cnpj: cnpjOk ? alvo : '', franquia, notas: escolhidas, buscando: busca.estado === 'buscando' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alvo, cnpjOk, franquia, escolhidas, busca.estado]);

  const alternar = (id) => setMarcadas((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const autorizadas = busca.notas.filter((n) => n.autorizada);
  const totalMarcado = escolhidas.reduce((s, n) => s + n.valor, 0);

  return (
    <>
      {erroCadastro && <p className="fraco">Não deu para carregar o cadastro de franqueados ({erroCadastro}): digite o CNPJ.</p>}
      <div className="campos">
        <div className="campo-largo">
          <label htmlFor="cliente-franquia">Cliente franqueado</label>
          <select id="cliente-franquia" value={franquia ? franquia.cnpj : ''} onChange={(e) => setCnpj(e.target.value)} disabled={ocupado}>
            <option value="">{franquias === null ? 'Carregando…' : 'Escolha no cadastro…'}</option>
            {ordenadas.map((f) => (
              <option key={f.cnpj} value={f.cnpj}>
                {nomeDe(f)} — {fmtCnpj(f.cnpj)}
                {f.cidade ? ` — ${f.cidade}/${f.uf ?? ''}` : ''}
                {f.ativo === false ? ' (inativo)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="cliente-cnpj">ou o CNPJ</label>
          <input id="cliente-cnpj" value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0000-00" disabled={ocupado} />
        </div>
        <div>
          <label htmlFor="notas-desde">Notas emitidas de (opcional)</label>
          <input id="notas-desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} disabled={ocupado} />
        </div>
        <div>
          <label htmlFor="notas-ate">até (opcional)</label>
          <input id="notas-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} disabled={ocupado} />
        </div>
      </div>
      {franquia && <DadosDaFranquia f={franquia} />}
      {cnpjOk && !franquia && franquias !== null && (
        <p className="fraco">
          CNPJ fora do cadastro de franqueados — dá para gerar, mas o markup vem no padrão. <a href="/pedidos/clientes">Cadastrar</a>
        </p>
      )}

      {busca.estado === 'buscando' && <p className="fraco">Buscando as notas no Tiny…</p>}
      {busca.erro && (
        <div className="aviso">
          <strong>Erro</strong> {busca.erro}
        </div>
      )}
      {busca.estado === 'fim' && !busca.notas.length && (
        <p className="fraco">Nenhuma nota de saída para este CNPJ no Tiny{desde || ate ? ' no período' : ''}.</p>
      )}

      {busca.notas.length > 0 && (
        <details style={{ marginTop: '0.75rem' }}>
          <summary>
            {escolhidas.length} de {busca.notas.length} {busca.notas.length === 1 ? 'nota' : 'notas'} no lote (R$ {brl(totalMarcado)}) — mudar
          </summary>
          <p className="fraco" style={{ marginBottom: '0.25rem' }}>
            Vêm marcadas as autorizadas que ainda não entraram em lote importado na Olist (senão o estoque entra em dobro).
            {!busca.historicoDisponivel && ' Histórico de lotes indisponível: confira à mão o que já foi importado.'}
          </p>
          <div className="grupo-botoes" style={{ marginBottom: '0.5rem' }}>
            <button type="button" className="link" onClick={() => setMarcadas(autorizadas.map((n) => n.id))} disabled={ocupado}>
              marcar todas as autorizadas
            </button>
            <button type="button" className="link" onClick={() => setMarcadas([])} disabled={ocupado}>
              desmarcar todas
            </button>
          </div>
          <div className="tabela-rolavel">
            <table>
              <thead>
                <tr>
                  <th />
                  <th>NF</th>
                  <th>Emissão</th>
                  <th className="num">Valor</th>
                  <th>Situação no Tiny</th>
                  <th>Lote</th>
                </tr>
              </thead>
              <tbody>
                {busca.notas.map((n) => (
                  <tr key={n.id} style={n.autorizada ? undefined : { opacity: 0.55 }}>
                    <td>
                      <input
                        type="checkbox"
                        style={{ width: 'auto' }}
                        aria-label={`Incluir NF ${n.numero}`}
                        checked={marcadas.includes(n.id)}
                        disabled={!n.autorizada || ocupado}
                        onChange={() => alternar(n.id)}
                      />
                    </td>
                    <td>{n.numero}</td>
                    <td>{dataBr(n.emissao)}</td>
                    <td className="num">{brl(n.valor)}</td>
                    <td>{n.situacao || '—'}</td>
                    <td>
                      {n.lote ? (
                        <span className={`marca${n.lote.status === 'importado_olist' ? ' marca-ok' : ''}`}>
                          {n.lote.status === 'importado_olist' ? 'importado' : 'gerado'} em{' '}
                          {new Date(n.lote.criado_em).toLocaleDateString('pt-BR')}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}

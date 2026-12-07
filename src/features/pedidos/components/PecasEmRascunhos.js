// /pedidos/pecas — em que rascunhos e pedidos estão as peças digitadas.
//
// Para separar peças guardadas em outro estoque: a pessoa digita as peças
// (uma por linha) e a data inicial, a tela lê os pedidos rascunho do Shopify
// criados desde então e mostra, por grupo (rascunho em aberto, pedido ainda
// não enviado, pedido enviado), quantas peças de cada cor e tamanho há.
// "Baixar PDF" imprime o relatório completo, com o detalhe de cada rascunho.
// Só lê: nada é alterado no Shopify.

'use client';

import { useState } from 'react';
import AbasAtacado from '@/components/ui/AbasAtacado';
import { hoje, somarDias } from '@/lib/datas';
import { lerPecas } from '@/lib/pecasEmRascunhos';
import { usePecasEmRascunhos } from '../hooks/usePecasEmRascunhos';
import { abrirRelatorioPdf } from './relatorioPecasEmRascunhos';

const numero = (n) => Number(n).toLocaleString('pt-BR');

function Resumo({ grupo, tamanhos }) {
  if (!grupo.resumo.length) return <p className="fraco">Nenhuma peça.</p>;
  const somaTamanho = (t) => grupo.resumo.reduce((s, l) => s + (l.porTamanho[t] ?? 0), 0);
  return (
    <div className="tabela-rolavel">
      <table>
        <thead>
          <tr>
            <th>Peça</th>
            <th>Cor</th>
            {tamanhos.map((t) => (
              <th key={t} className="num">
                {t}
              </th>
            ))}
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {grupo.resumo.map((l) => (
            <tr key={`${l.peca}|${l.cor}`}>
              <td>{l.peca}</td>
              <td>{l.cor}</td>
              {tamanhos.map((t) => (
                <td key={t} className="num">
                  {l.porTamanho[t] ? numero(l.porTamanho[t]) : '–'}
                </td>
              ))}
              <td className="num forte">{numero(l.total)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={2} className="forte">
              Total
            </td>
            {tamanhos.map((t) => (
              <td key={t} className="num forte">
                {numero(somaTamanho(t))}
              </td>
            ))}
            <td className="num forte">{numero(grupo.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function PecasEmRascunhos() {
  const { estado, erro, espera, busca, relatorio, escanear, parar } = usePecasEmRascunhos();
  const [texto, setTexto] = useState('');
  const [desde, setDesde] = useState(() => somarDias(hoje(), -30));
  const [bloqueado, setBloqueado] = useState(false);
  const rodando = estado === 'rodando' || estado === 'parando';
  const pecas = lerPecas(texto);

  function iniciar(e) {
    e.preventDefault();
    if (pecas.length && desde) escanear({ pecas, desde });
  }

  const naoAchadas = estado === 'fim' && relatorio ? busca.pecas.filter((p) => !relatorio.porPeca[p]) : [];

  return (
    <>
      <AbasAtacado />
      <div className="cabecalho-pagina">
        <h2>Peças em rascunhos</h2>
      </div>

      <form className="cartao" onSubmit={iniciar}>
        <p className="fraco" style={{ marginTop: 0 }}>
          Lista os rascunhos e pedidos do Shopify que têm as peças abaixo, com a quantidade de cada cor e tamanho. Vale o nome
          do modelo, sem a cor (ex.: &quot;Regata Assimétrica&quot;). A ordem das palavras e os acentos não importam. Só lê:
          nada é alterado no Shopify.
        </p>
        <div className="campos">
          <div className="campo-largo">
            <label htmlFor="pecas">Peças, uma por linha</label>
            <textarea
              id="pecas"
              rows={5}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={'Regata Frente Única\nRegata Assimétrica'}
              disabled={rodando}
            />
          </div>
          <div>
            <label htmlFor="desde">Rascunhos criados desde</label>
            <input id="desde" type="date" value={desde} max={hoje()} onChange={(e) => setDesde(e.target.value)} disabled={rodando} />
          </div>
        </div>
        <div className="grupo-botoes" style={{ marginTop: '0.75rem' }}>
          {rodando ? (
            <button type="button" className="secundario" onClick={parar} disabled={estado === 'parando'}>
              {estado === 'parando' ? 'Parando…' : 'Parar'}
            </button>
          ) : (
            <button type="submit" disabled={!pecas.length || !desde}>
              Escanear {pecas.length > 0 && `${pecas.length} ${pecas.length === 1 ? 'peça' : 'peças'}`}
            </button>
          )}
          <button
            type="button"
            className="secundario"
            onClick={() => setBloqueado(!abrirRelatorioPdf({ busca, relatorio }))}
            disabled={!relatorio || rodando}
          >
            Baixar PDF
          </button>
        </div>
      </form>

      {bloqueado && (
        <div className="aviso">
          <p style={{ margin: 0 }}>O navegador bloqueou a janela do relatório. Libere pop-ups para esta página.</p>
        </div>
      )}

      {erro && (
        <div className="aviso">
          <p style={{ margin: 0 }}>{erro}</p>
        </div>
      )}

      {busca && (
        <p className="fraco" role="status">
          {numero(busca.lidos)} rascunhos lidos · {busca.rascunhos.length} com as peças
          {estado === 'fim' && '. Concluído.'}
          {estado === 'interrompido' && '. Busca interrompida: o resultado pode estar incompleto.'}
          {espera && (
            <>
              <br />
              Limite de chamadas do Shopify. Tentando de novo em {espera}s.
            </>
          )}
        </p>
      )}

      {naoAchadas.length > 0 && (
        <div className="aviso">
          <p style={{ margin: 0 }}>
            Nenhum rascunho com: {naoAchadas.join(', ')}. Confira se o nome é igual ao do produto no Shopify, sem a cor.
          </p>
        </div>
      )}

      {relatorio &&
        relatorio.grupos.map((g) => (
          <section key={g.chave} className="cartao">
            <h3 style={{ marginTop: 0 }}>
              {g.titulo}: {numero(g.total)} peças em {g.rascunhos.length}{' '}
              {g.rascunhos.length === 1 ? 'documento' : 'documentos'}
            </h3>
            <p className="fraco">{g.descricao}</p>
            <Resumo grupo={g} tamanhos={relatorio.tamanhos} />
          </section>
        ))}

      {relatorio?.cancelados.length > 0 && (
        <p className="fraco">
          Fora do relatório (pedido cancelado ou apagado):{' '}
          {relatorio.cancelados.map((r) => `${r.nome}${r.pedido ? ` (pedido ${r.pedido.nome})` : ''}, ${r.total} peças`).join('; ')}.
        </p>
      )}
    </>
  );
}

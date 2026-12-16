// "Buscar nas NFs" — janela da tela de transportadoras que sugere, pelas NFs
// já emitidas no Tiny, a transportadora de cada cliente franqueado que ainda
// sai pelos Correios. Nada é gravado até clicar em "Cadastrar e vincular".

'use client';

import { formatarCnpj } from '@/lib/format';

function Encontrada({ linha }) {
  const { estado, resultado, erro, gravado } = linha;
  if (estado === 'fila') return <span className="fraco">na fila</span>;
  if (estado === 'lendo') return <span className="fraco">lendo as NFs…</span>;
  if (estado === 'erro') return <span className="marca marca-erro">{erro}</span>;

  const { sugestao, nota, existente, faltam, totalNotas, lidas } = resultado;
  if (!sugestao) {
    const autorizadas = lidas.filter((l) => l.autorizada).length;
    return (
      <span className="fraco">
        {totalNotas === 0
          ? 'nenhuma NF no Tiny para este CNPJ'
          : `${autorizadas} NF(s) autorizada(s) lida(s), todas pelos Correios ou sem transportador`}
      </span>
    );
  }
  return (
    <>
      <div className="forte">{sugestao.nome}</div>
      <div className="fraco mono">{formatarCnpj(sugestao.cnpj)}</div>
      <div className="fraco">
        {[sugestao.cidade, sugestao.uf].filter(Boolean).join(' / ')}
        {nota && ` · NF ${nota.numero ?? '?'} de ${nota.data ?? '?'}`}
      </div>
      {existente ? (
        <span className="marca marca-ok">já no cadastro{existente.ativo ? '' : ' (inativa)'}</span>
      ) : (
        <span className="marca marca-atacado">nova — será cadastrada</span>
      )}
      {faltam.length > 0 && <span className="marca marca-erro">falta na NF: {faltam.join(', ')}</span>}
      {erro && <div className="marca marca-erro">{erro}</div>}
      {estado === 'gravando' && <div className="fraco">gravando…</div>}
      {estado === 'gravado' && (
        <div className="marca marca-ok">{gravado?.criada ? 'cadastrada e vinculada' : 'vinculada'}</div>
      )}
    </>
  );
}

export default function BuscaNasNfs({ busca, marcar, gravar, fechar }) {
  const { linhas, lendo, gravando, erro } = busca;
  const marcadas = (linhas ?? []).filter((l) => l.marcado && l.estado === 'pronto').length;
  const lidas = (linhas ?? []).filter((l) => !['fila', 'lendo'].includes(l.estado)).length;

  return (
    <>
      <p className="fraco" style={{ marginTop: 0 }}>
        Clientes franqueados sem transportadora (ou com uma inativa). Para cada um, são lidas no Tiny as últimas NFs
        autorizadas, e a transportadora da mais recente que não seja Correios vira a sugestão. Confira e marque quem
        deve ser vinculado.
      </p>
      {erro && (
        <div className="aviso">
          <p style={{ margin: 0 }}>{erro}</p>
        </div>
      )}
      {!linhas ? (
        !erro && <p className="fraco">Carregando clientes…</p>
      ) : linhas.length === 0 ? (
        <div className="vazio">Todos os clientes franqueados já têm transportadora.</div>
      ) : (
        <div className="lista-rolavel">
          <table>
            <thead>
              <tr>
                <th />
                <th>Cliente</th>
                <th>Hoje</th>
                <th>Transportadora nas NFs</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => {
                const podeMarcar =
                  l.estado === 'pronto' && !!l.resultado?.sugestao && l.resultado.faltam.length === 0 && !gravando;
                return (
                  <tr key={l.cnpj}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Vincular ${l.nome}`}
                        checked={!!l.marcado}
                        disabled={!podeMarcar}
                        onChange={(e) => marcar(l.cnpj, e.target.checked)}
                      />
                    </td>
                    <td>
                      <div className="forte">{l.nome || '—'}</div>
                      <div className="fraco mono">{formatarCnpj(l.cnpj)}</div>
                    </td>
                    <td>
                      {l.atual ? (
                        <>
                          {l.atual.nome} <span className="marca marca-erro">inativa</span>
                        </>
                      ) : (
                        <span className="fraco">Correios</span>
                      )}
                    </td>
                    <td>
                      <Encontrada linha={l} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="rodape-modal">
        <span className="fraco" style={{ marginRight: 'auto' }}>
          {linhas ? `${lidas} de ${linhas.length} lido(s)${lendo ? '…' : ''}` : ''}
        </span>
        <button type="button" className="secundario" onClick={fechar}>
          Fechar
        </button>
        <button type="button" onClick={gravar} disabled={lendo || gravando || marcadas === 0}>
          {gravando ? 'Gravando…' : `Cadastrar e vincular (${marcadas})`}
        </button>
      </div>
    </>
  );
}

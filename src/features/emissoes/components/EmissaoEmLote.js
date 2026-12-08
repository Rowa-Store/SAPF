// Peças da emissão em lote (ver hooks/useEmissaoEmLote.js): o botão do
// cabeçalho, o checkbox das linhas e a barra com a confirmação, o andamento,
// o cancelamento e o resumo do lote.

'use client';

/** "Selecionar múltiplos" / "Sair da seleção" — vai no cabeçalho da tela. */
export function BotaoSelecionarMultiplos({ lote }) {
  return (
    <button
      className={lote.selecionando ? 'secundario' : undefined}
      onClick={lote.alternarModo}
      disabled={lote.rodando}
      title={
        lote.selecionando
          ? 'Sai da seleção sem emitir nada'
          : 'Marca várias notas ainda não emitidas para emitir de uma vez'
      }
    >
      {lote.selecionando ? 'Sair da seleção' : 'Selecionar múltiplos'}
    </button>
  );
}

/** Cabeçalho da coluna de seleção: marca/desmarca todas as pendentes da lista. */
export function CabecalhoSelecao({ lote, itens }) {
  const pendentes = itens.filter(lote.pendente);
  const marcadas = pendentes.filter((i) => lote.selecionados.has(i.id)).length;
  return (
    <th className="coluna-selecao">
      <input
        type="checkbox"
        aria-label="Selecionar todas as pendentes"
        title="Selecionar todas as pendentes desta lista"
        checked={pendentes.length > 0 && marcadas === pendentes.length}
        ref={(el) => el && (el.indeterminate = marcadas > 0 && marcadas < pendentes.length)}
        onChange={() => lote.alternarTodos(itens)}
        disabled={lote.rodando || pendentes.length === 0}
      />
    </th>
  );
}

/** Checkbox da linha — só nas pendentes de emissão. */
export function CelulaSelecao({ lote, item, rotulo }) {
  return (
    <td className="coluna-selecao">
      {lote.pendente(item) && (
        <input
          type="checkbox"
          aria-label={`Selecionar ${rotulo}`}
          checked={lote.selecionados.has(item.id)}
          onChange={() => lote.alternar(item.id)}
          disabled={lote.rodando}
        />
      )}
    </td>
  );
}

/**
 * Barra (grudada no topo da tabela) com a contagem, o "Emitir N notas", a
 * confirmação, o andamento com o "Cancelar emissão" e, no fim, o resumo.
 *
 * `nomeDe(item)`: como a nota aparece (#1024, #T1024).
 * `descreverEmitida(item, corpo)`: linha do resumo de uma nota emitida.
 */
export function BarraEmissaoEmLote({ lote, itens, nomeDe, descreverEmitida }) {
  const { execucao } = lote;
  if (!lote.selecionando && !execucao) return null;

  if (execucao && execucao.estado !== 'fim') {
    const cancelando = execucao.estado === 'cancelando';
    let andamento;
    if (cancelando) andamento = 'Cancelando — a nota que já está no Tiny termina; as próximas não são enviadas.';
    else if (execucao.esperandoLimite) {
      andamento =
        `Limite de chamadas da API do Tiny atingido em ${nomeDe(execucao.atual)} (nada foi emitido) — ` +
        `tentando de novo em ${execucao.esperandoLimite} s.`;
    } else if (execucao.atual) andamento = `Emitindo ${nomeDe(execucao.atual)}…`;
    else andamento = 'Pausa entre as notas, para não estourar o limite de chamadas do Tiny…';
    return (
      <div className="barra-lote" role="status">
        <span className="barra-lote-contagem">
          <strong>
            Nota {Math.min(execucao.indice + 1, execucao.total)} de {execucao.total}
          </strong>{' '}
          · {andamento}
        </span>
        <div className="grupo-botoes">
          <button className="secundario" onClick={lote.cancelarLote} disabled={cancelando}>
            {cancelando ? 'Cancelando…' : 'Cancelar emissão'}
          </button>
        </div>
      </div>
    );
  }

  if (execucao?.estado === 'fim') {
    const { emitidas, falhas, naoEnviadas, cancelado } = execucao.resultado;
    const partes = [
      `${emitidas.length} emitida(s)`,
      falhas.length > 0 && `${falhas.length} com erro`,
      naoEnviadas.length > 0 && `${naoEnviadas.length} não enviada(s)`,
    ].filter(Boolean);
    return (
      <div className={`aviso aviso-fechavel ${falhas.length === 0 ? 'aviso-ok' : ''}`}>
        <div>
          <strong>
            Emissão em lote {cancelado ? 'cancelada' : 'concluída'}: {partes.join(', ')}.
          </strong>
          {emitidas.length > 0 && (
            <ul>
              {emitidas.map(({ item, corpo }) => (
                <li key={item.id}>{descreverEmitida(item, corpo)}</li>
              ))}
            </ul>
          )}
          {falhas.length > 0 && (
            <>
              <p style={{ marginBottom: 0 }}>Não saíram — veja o motivo na linha:</p>
              <ul>
                {falhas.map(({ item, erro }) => (
                  <li key={item.id} className="texto-erro">
                    <strong>{nomeDe(item)}</strong>: {erro}
                  </li>
                ))}
              </ul>
            </>
          )}
          {naoEnviadas.length > 0 && (
            <p style={{ marginBottom: 0 }}>
              Não enviadas (cancelado): {naoEnviadas.map(nomeDe).join(', ')} — continuam pendentes.
            </p>
          )}
        </div>
        <button className="secundario pequeno" onClick={lote.fechar}>
          Fechar
        </button>
      </div>
    );
  }

  const escolhidos = lote.escolhidos(itens);
  const pendentes = itens.filter(lote.pendente).length;

  if (lote.confirmando && escolhidos.length > 0) {
    return (
      <div className="barra-lote confirmacao">
        <span className="barra-lote-contagem">
          <strong>Emitir {escolhidos.length} nota(s)?</strong> {escolhidos.map(nomeDe).join(', ')}. Isso dá valor
          fiscal real e é irreversível. Quem ainda não tem rascunho ganha um agora, montado do Shopify — se a nota
          tiver algum alerta, ela é pulada para você conferir na linha. As notas saem uma por vez, com uma pausa entre
          elas por causa do limite da API do Tiny — dá para cancelar no meio.
        </span>
        <div className="grupo-botoes">
          <button onClick={() => lote.iniciar(itens)}>Sim, emitir {escolhidos.length}</button>
          <button className="secundario" onClick={() => lote.setConfirmando(false)}>
            Voltar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="barra-lote">
      <span className="barra-lote-contagem">
        {pendentes === 0
          ? 'Nenhuma nota pendente de emissão nesta lista.'
          : `${escolhidos.length} de ${pendentes} nota(s) pendente(s) selecionada(s)`}
      </span>
      <div className="grupo-botoes">
        <button className="secundario" onClick={lote.alternarModo}>
          Cancelar
        </button>
        <button onClick={() => lote.setConfirmando(true)} disabled={escolhidos.length === 0}>
          Emitir {escolhidos.length || ''} nota(s)
        </button>
      </div>
    </div>
  );
}

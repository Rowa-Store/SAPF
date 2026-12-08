'use client';

import { useRef, useState } from 'react';
import { emitirEmLote } from '@/lib/emissaoEmLote';

/**
 * Seleção múltipla e emissão em lote das notas ainda não emitidas — usada
 * nas notas B2B e nas transferências. Quem não tem rascunho ganha um na hora
 * (ver `emitirNoLote` em useAtacado / useTransferencias).
 *
 * "Selecionar múltiplos" liga o modo de seleção (checkbox nas linhas que dá
 * para emitir); "Emitir N notas" pede confirmação na própria tela e roda a
 * fila de lib/emissaoEmLote.js — uma nota por vez, esperando o limite de
 * chamadas do Tiny quando ele recusa. Cancelar para antes da próxima nota.
 *
 * @param {object} opcoes
 * @param {(item) => boolean} opcoes.pendente se a linha pode entrar no lote
 * @param {(item) => Promise<{ok, corpo?, erro?, limite?}>} opcoes.emitirUm
 */
export function useEmissaoEmLote({ pendente, emitirUm }) {
  const [selecionando, setSelecionando] = useState(false);
  const [selecionados, setSelecionados] = useState(() => new Set());
  const [confirmando, setConfirmando] = useState(false);
  // null | { estado: 'rodando'|'cancelando'|'fim', total, indice, atual, esperandoLimite, resultado? }
  const [execucao, setExecucao] = useState(null);
  const cancelar = useRef(false);

  const rodando = execucao?.estado === 'rodando' || execucao?.estado === 'cancelando';

  function alternarModo() {
    if (rodando) return;
    setSelecionando((atual) => !atual);
    setSelecionados(new Set());
    setConfirmando(false);
  }

  function alternar(id) {
    if (rodando) return;
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  /** Marca (ou desmarca, se todas já estão) as pendentes da lista dada. */
  function alternarTodos(itens) {
    if (rodando) return;
    const ids = itens.filter(pendente).map((i) => i.id);
    setSelecionados((atual) => {
      const todas = ids.length > 0 && ids.every((id) => atual.has(id));
      return todas ? new Set() : new Set(ids);
    });
  }

  /** As selecionadas que ainda estão na lista e ainda dá para emitir, na ordem da tela. */
  function escolhidos(itens) {
    return itens.filter((i) => selecionados.has(i.id) && pendente(i));
  }

  async function iniciar(itens) {
    const fila = escolhidos(itens);
    setConfirmando(false);
    if (rodando || fila.length === 0) return;
    cancelar.current = false;
    setExecucao({ estado: 'rodando', total: fila.length, indice: 0, atual: null, esperandoLimite: null });
    const resultado = await emitirEmLote(fila, {
      emitirUm,
      deveParar: () => cancelar.current,
      aoMudar: ({ atual, indice, esperandoLimite }) =>
        setExecucao((e) => (e ? { ...e, indice, esperandoLimite, atual } : e)),
    });
    setSelecionados(new Set());
    setExecucao((e) => ({ ...e, estado: 'fim', atual: null, esperandoLimite: null, resultado }));
  }

  function cancelarLote() {
    if (execucao?.estado !== 'rodando') return;
    cancelar.current = true;
    setExecucao((e) => ({ ...e, estado: 'cancelando' }));
  }

  /** Fecha o resumo do lote; sai do modo de seleção. */
  function fechar() {
    if (rodando) return;
    setExecucao(null);
    setSelecionando(false);
    setSelecionados(new Set());
  }

  return {
    selecionando,
    selecionados,
    pendente,
    confirmando,
    setConfirmando,
    execucao,
    rodando,
    alternarModo,
    alternar,
    alternarTodos,
    escolhidos,
    iniciar,
    cancelarLote,
    fechar,
  };
}

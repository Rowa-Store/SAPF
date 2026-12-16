'use client';

import { useRef, useState } from 'react';
import { somenteDigitos } from '@/lib/utils';

async function lerJson(resposta, mensagemPadrao) {
  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(corpo.erro ?? mensagemPadrao);
  return corpo;
}

/** Cliente franqueado que ainda sai pelos Correios: sem transportadora, ou
 *  anexado a uma inativa. */
function semTransportadora(f) {
  return f.ativo !== false && somenteDigitos(f.cnpj) && (!f.transportadora || !f.transportadora.ativo);
}

/**
 * "Buscar nas NFs" (/pedidos/transportadoras): para cada cliente franqueado
 * sem transportadora, lê no Tiny a transportadora das últimas NFs emitidas
 * para ele (um cliente por vez — limite de chamadas da API) e, depois da
 * conferência na tela, cadastra o que falta e anexa os marcados.
 *
 * Cada linha: { cnpj, nome, atual, estado, resultado?, erro?, marcado }
 *   estado: 'fila' | 'lendo' | 'pronto' | 'erro' | 'gravando' | 'gravado'
 */
export function useBuscaNasNfs({ aoGravar } = {}) {
  const [busca, setBusca] = useState(null); // { linhas, lendo, gravando, erro }
  const cancelado = useRef(false);

  function atualizarLinha(cnpj, mudancas) {
    setBusca((atual) => atual && { ...atual, linhas: atual.linhas.map((l) => (l.cnpj === cnpj ? { ...l, ...mudancas } : l)) });
  }

  async function abrir() {
    cancelado.current = false;
    setBusca({ linhas: null, lendo: true, gravando: false, erro: null });
    let franquias;
    try {
      ({ franquias } = await lerJson(await fetch('/api/franquias'), 'Falha ao carregar os clientes'));
    } catch (e) {
      setBusca((atual) => atual && { ...atual, lendo: false, erro: e.message });
      return;
    }

    const vistos = new Set();
    const linhas = franquias.filter(semTransportadora).flatMap((f) => {
      const cnpj = somenteDigitos(f.cnpj);
      if (vistos.has(cnpj)) return [];
      vistos.add(cnpj);
      return [{ cnpj, nome: f.apelido || f.razao_social || '', razao: f.razao_social || '', atual: f.transportadora, estado: 'fila', marcado: false }];
    });
    setBusca((atual) => atual && { ...atual, linhas });

    for (const linha of linhas) {
      if (cancelado.current) return;
      atualizarLinha(linha.cnpj, { estado: 'lendo' });
      try {
        const resultado = await lerJson(
          await fetch(`/api/transportadoras/sugestoes?cnpj=${linha.cnpj}`),
          'Falha ao ler as notas'
        );
        const podeGravar = !!resultado.sugestao && resultado.faltam.length === 0;
        atualizarLinha(linha.cnpj, { estado: 'pronto', resultado, marcado: podeGravar });
      } catch (e) {
        atualizarLinha(linha.cnpj, { estado: 'erro', erro: e.message });
      }
    }
    setBusca((atual) => atual && { ...atual, lendo: false });
  }

  function marcar(cnpj, marcado) {
    atualizarLinha(cnpj, { marcado });
  }

  async function gravar() {
    const marcadas = busca.linhas.filter((l) => l.marcado && l.estado === 'pronto');
    setBusca((atual) => ({ ...atual, gravando: true }));
    for (const linha of marcadas) {
      atualizarLinha(linha.cnpj, { estado: 'gravando' });
      try {
        const corpo = await lerJson(
          await fetch('/api/transportadoras/sugestoes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              cnpj: linha.cnpj,
              nome: linha.razao || linha.nome,
              transportadora: linha.resultado.sugestao,
            }),
          }),
          'Falha ao gravar'
        );
        atualizarLinha(linha.cnpj, { estado: 'gravado', marcado: false, gravado: corpo });
      } catch (e) {
        atualizarLinha(linha.cnpj, { estado: 'pronto', erro: e.message });
      }
    }
    setBusca((atual) => atual && { ...atual, gravando: false });
    aoGravar?.();
  }

  function fechar() {
    cancelado.current = true;
    setBusca(null);
  }

  return { busca, abrir, marcar, gravar, fechar };
}

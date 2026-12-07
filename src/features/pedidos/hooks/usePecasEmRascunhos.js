'use client';

// Relatório de peças em rascunhos: lê os pedidos rascunho do Shopify desde
// o dia escolhido, 100 por página — ou só os rascunhos e pedidos pelos
// números — e guarda os que têm alguma das peças.
// Só lê. Se o Shopify recusar por limite de custo (429), espera e tenta de novo.

import { useMemo, useRef, useState } from 'react';
import { montarRelatorio } from '@/lib/pecasEmRascunhos';

const ESPERA_LIMITE_S = 10;
const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

export function usePecasEmRascunhos() {
  // parado | rodando | parando | fim | interrompido
  const [estado, setEstado] = useState('parado');
  const [erro, setErro] = useState(null);
  const [espera, setEspera] = useState(null);
  // { pecas, desde, numeros, inicio, fim, lidos, rascunhos, naoAchados }
  const [busca, setBusca] = useState(null);
  const parar = useRef(false);

  async function lerPagina(parametros) {
    for (;;) {
      const resposta = await fetch(`/api/pedidos/pecas?${parametros}`);
      if (resposta.status === 429) {
        for (let s = ESPERA_LIMITE_S; s > 0; s -= 1) {
          if (parar.current) return null;
          setEspera(s);
          await esperar(1000);
        }
        setEspera(null);
        continue;
      }
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok) throw new Error(corpo.erro ?? 'Falha ao ler o Shopify');
      return corpo;
    }
  }

  /** `numeros` (lista de "#D123"/"#123") busca só esses; vazio, busca por período desde `desde`. */
  async function escanear({ pecas, desde, numeros = [] }) {
    parar.current = false;
    setErro(null);
    setEstado('rodando');
    let atual = { pecas, desde, numeros, inicio: new Date().toISOString(), fim: null, lidos: 0, rascunhos: [], naoAchados: [] };
    setBusca(atual);
    let cursor = null;
    let concluido = false;
    try {
      while (!parar.current) {
        const parametros = new URLSearchParams(numeros.length ? {} : { desde });
        numeros.forEach((n) => parametros.append('numero', n));
        pecas.forEach((p) => parametros.append('peca', p));
        if (cursor) parametros.set('cursor', cursor);
        const pagina = await lerPagina(parametros);
        if (!pagina) break;
        atual = {
          ...atual,
          lidos: atual.lidos + pagina.lidos,
          rascunhos: [...atual.rascunhos, ...pagina.rascunhos],
          naoAchados: [...atual.naoAchados, ...pagina.naoAchados],
        };
        cursor = pagina.proximo;
        if (!cursor) {
          concluido = true;
          atual.fim = new Date().toISOString();
        }
        setBusca(atual);
        if (concluido) break;
      }
    } catch (e) {
      setErro(e.message.startsWith('Failed to fetch') ? `Falha de rede: ${e.message}` : e.message);
    }
    setEspera(null);
    setEstado(concluido ? 'fim' : 'interrompido');
  }

  function pararBusca() {
    parar.current = true;
    setEstado('parando');
  }

  const relatorio = useMemo(() => (busca ? montarRelatorio(busca.rascunhos, busca.pecas) : null), [busca]);

  return { estado, erro, espera, busca, relatorio, escanear, parar: pararBusca };
}

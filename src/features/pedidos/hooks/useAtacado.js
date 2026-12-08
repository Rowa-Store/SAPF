'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { somarDias } from '@/lib/datas';
import { textoEmailFranquia } from '@/lib/format';
import { erroDeConferencia, recusaPorLimite } from '@/lib/emissaoEmLote';

export const FILTROS_VAZIOS = {
  naoEmitidas: false,
  busca: '',
};

async function lerJson(resposta, mensagemPadrao) {
  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw Object.assign(new Error(corpo.erro ?? mensagemPadrao), { status: resposta.status });
  return corpo;
}

/**
 * /pedidos — tela única de atacado: pedidos do Shopify, o rascunho da nota no
 * Tiny, a emissão e o DANFE, tudo na mesma linha.
 *
 * Por linha há dois estados independentes: a ação em andamento (sempre com
 * confirmação na própria tela antes de gravar — nunca window.confirm, que o
 * navegador pode bloquear) e a conferência da nota no Tiny.
 *
 * Criar o rascunho a partir da linha lê o preview primeiro e mostra os
 * alertas no painel de confirmação: é o mesmo payload que vai para o Tiny.
 * Para ajustar itens ou cliente antes, a conferência completa continua em
 * /pedidos/[id]/rascunho.
 *
 * A lista vem POR DIA do servidor: abre no dia de hoje e a navegação volta
 * um dia por vez. Uma busca não se prende a dia — vem paginada por cursor
 * do Shopify, 50 por vez. O filtro "não emitidas" é aplicado na lista já
 * carregada.
 *
 * O nº da NF nunca é digitado: vem da nota autorizada no Tiny. Toda linha da
 * página aberta que tem nota no Tiny mas ainda não tem número é conferida
 * sozinha, uma por vez (a API do Tiny tem limite de chamadas por minuto).
 *
 * `api` é de onde vêm a lista e o preview: /api/pedidos (B2B) ou /api/varejo
 * (B2C, /varejo). Rascunho, emissão e situação são sempre os de
 * /api/pedidos/[id] — servem aos dois.
 */
export function useAtacado({ api = '/api/pedidos' } = {}) {
  const [pedidos, setPedidos] = useState(null);
  const [erro, setErro] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [carregando, setCarregando] = useState(false);
  // Cursor de cada página já aberta (o da 1ª é null) e o da próxima, se houver.
  const [cursores, setCursores] = useState([null]);
  const [proximoCursor, setProximoCursor] = useState(null);
  // Busca que valeu na última carga — a do campo só vale ao aplicar.
  const [buscaAplicada, setBuscaAplicada] = useState('');
  // Dia aberto (AAAA-MM-DD; null numa busca) e o "hoje" do servidor, que é
  // o de São Paulo — o relógio do navegador pode estar em outro fuso.
  const [dia, setDia] = useState(null);
  const [diaDeHoje, setDiaDeHoje] = useState(null);
  const [diaCompleto, setDiaCompleto] = useState(true);


  // { [id]: { fase: 'confirmar-rascunho'|'confirmar-emissao-direta'|'confirmar-emissao'|'enviando'|'erro',
  //           preview?: { carregando, dados?, erro? }, erro? } }
  const [acoes, setAcoes] = useState({});
  // ids já conferidos automaticamente nesta carga — não repete a cada render.
  const conferidos = useRef(new Set());
  // Rascunhos criados pela emissão em lote: numa nova tentativa (limite do
  // Tiny na emissão), a fila não cria outro.
  const rascunhosDoLote = useRef(new Set());

  const carregar = useCallback(async ({ cursor = null, busca = '', dia: diaPedido = null } = {}) => {
    setCarregando(true);
    setErro(null);
    try {
      const query = new URLSearchParams();
      if (cursor) query.set('cursor', cursor);
      if (busca.trim()) query.set('busca', busca.trim());
      else if (diaPedido) query.set('dia', diaPedido);
      const corpo = await lerJson(await fetch(`${api}?${query}`), 'Falha ao carregar');
      setPedidos(corpo.pedidos);
      setProximoCursor(corpo.proximoCursor);
      setDia(corpo.dia ?? null);
      setDiaDeHoje(corpo.hoje ?? null);
      setDiaCompleto(corpo.diaCompleto !== false);
      setAcoes({});
      return true;
    } catch (e) {
      setErro(e.message);
      return false;
    } finally {
      setCarregando(false);
    }
  }, [api]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function atualizarFiltro(campo, valor) {
    setFiltros((atual) => ({ ...atual, [campo]: valor }));
  }

  // Busca nova, lista nova: volta para a primeira página (sem busca, hoje).
  async function buscar(busca = filtros.busca) {
    if (await carregar({ busca })) {
      setCursores([null]);
      setBuscaAplicada(busca);
    }
  }

  function limparFiltros() {
    setFiltros(FILTROS_VAZIOS);
    if (buscaAplicada) buscar('');
  }

  const pagina = cursores.length;

  async function proximaPagina() {
    if (!proximoCursor || carregando) return;
    const cursor = proximoCursor;
    if (await carregar({ cursor, busca: buscaAplicada })) {
      setCursores((atual) => [...atual, cursor]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function paginaAnterior() {
    if (cursores.length <= 1 || carregando) return;
    const anteriores = cursores.slice(0, -1);
    if (await carregar({ cursor: anteriores[anteriores.length - 1], busca: buscaAplicada })) {
      setCursores(anteriores);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function irParaDia(novo) {
    if (!novo || carregando || (diaDeHoje && novo > diaDeHoje)) return;
    if (await carregar({ dia: novo })) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const diaAnterior = () => dia && irParaDia(somarDias(dia, -1));
  const diaSeguinte = () => dia && irParaDia(somarDias(dia, 1));

  const filtrosAlterados = JSON.stringify(filtros) !== JSON.stringify(FILTROS_VAZIOS);

  function atualizarLinha(id, mudanca) {
    setPedidos((atual) => atual.map((p) => (p.id === id ? { ...p, ...mudanca } : p)));
  }

  function definirAcao(id, estado) {
    setAcoes((atual) => {
      if (!estado) {
        const { [id]: _remover, ...resto } = atual;
        return resto;
      }
      return { ...atual, [id]: estado };
    });
  }

  // Abre a confirmação de criar (só rascunho, ou rascunho + emissão) e já lê
  // o preview, para a pessoa ver os alertas e o total antes de confirmar.
  async function pedirCriacao(p, fase) {
    definirAcao(p.id, { fase, preview: { carregando: true } });
    try {
      const dados = await lerJson(await fetch(`${api}/${p.id}/preview`), 'Falha ao montar o preview do pedido');
      setAcoes((atual) =>
        atual[p.id]?.fase === fase ? { ...atual, [p.id]: { fase, preview: { carregando: false, dados } } } : atual
      );
    } catch (e) {
      setAcoes((atual) =>
        atual[p.id]?.fase === fase
          ? { ...atual, [p.id]: { fase, preview: { carregando: false, erro: e.message } } }
          : atual
      );
    }
  }

  async function enviarRascunho(p, dados) {
    if (dados.jaProcessado) {
      throw new Error(`Este pedido já tem rascunho no Tiny (nota ${dados.tinyNotaId ?? 'sem id retornado'}).`);
    }
    const corpo = await lerJson(
      await fetch(`/api/pedidos/${p.id}/rascunho`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: dados.payload,
          classificacao: dados.classificacao,
          orderName: dados.pedido.name,
          confirmacaoTeste: true,
        }),
      }),
      'O Tiny recusou a inclusão.'
    );
    atualizarLinha(p.id, { status: 'rascunho_criado', tinyNotaId: corpo.tinyNotaId, erro: null, erroEm: null });
    return corpo;
  }

  async function enviarEmissao(p) {
    const corpo = await lerJson(
      await fetch(`/api/pedidos/${p.id}/emitir`, { method: 'POST' }),
      'O Tiny recusou a emissão.'
    );
    atualizarLinha(p.id, { notaEmitida: true, numeroNf: corpo.numeroNf ?? p.numeroNf, erro: null, erroEm: null });
    return corpo;
  }

  async function executarNaLinha(p, operacao, aoConcluir) {
    definirAcao(p.id, { fase: 'enviando' });
    try {
      const corpo = await operacao();
      definirAcao(p.id, null);
      aoConcluir?.(corpo);
    } catch (e) {
      definirAcao(p.id, { fase: 'erro', erro: e.message });
      // O servidor guarda o mesmo erro; aqui só deixa o "Ver erro" na linha sem recarregar.
      atualizarLinha(p.id, { erro: e.message, erroEm: new Date().toISOString() });
    }
  }

  /** Reabre o último erro de rascunho/emissão guardado para a linha. */
  function verErro(p) {
    definirAcao(p.id, { fase: 'erro', erro: p.erro, erroEm: p.erroEm });
  }

  function criarRascunho(p) {
    const dados = acoes[p.id]?.preview?.dados;
    if (!dados) return;
    return executarNaLinha(
      p,
      () => enviarRascunho(p, dados),
      (corpo) => setAviso(`Rascunho ${corpo.tinyNotaId ?? ''} do pedido ${p.name} criado no Tiny.`)
    );
  }

  // Se o rascunho sair e a emissão falhar, a linha já fica como "rascunho
  // criado" para tentar de novo só a emissão.
  function criarEEmitir(p) {
    const dados = acoes[p.id]?.preview?.dados;
    if (!dados) return;
    return executarNaLinha(
      p,
      async () => {
        await enviarRascunho(p, dados);
        return enviarEmissao(p);
      },
      (corpo) => setAviso(avisoDeEmissao(p, corpo))
    );
  }

  function avisoDeEmissao(p, corpo) {
    const nota = `Nota do pedido ${p.name} emitida${corpo.numeroNf ? ` — NF nº ${corpo.numeroNf}` : ''}.`;
    return [nota, textoEmailFranquia(corpo.emailFranquia)].filter(Boolean).join(' ');
  }

  function emitir(p) {
    return executarNaLinha(
      p,
      () => enviarEmissao(p),
      (corpo) => setAviso(avisoDeEmissao(p, corpo))
    );
  }

  /**
   * Uma nota da emissão em lote (ver useEmissaoEmLote): nunca lança. Sem
   * rascunho, monta o preview e só cria (e emite) se ele vier sem alertas —
   * com alerta, o pedido fica para conferir na linha. `limite` quando o Tiny
   * recusou por excesso de chamadas: nada foi gravado naquele passo e a fila
   * tenta de novo (pulando o rascunho, se ele já saiu).
   */
  async function emitirNoLote(p) {
    definirAcao(p.id, { fase: 'enviando' });
    try {
      if (p.status !== 'rascunho_criado' && !rascunhosDoLote.current.has(p.id)) {
        const dados = await lerJson(await fetch(`${api}/${p.id}/preview`), 'Falha ao montar o preview do pedido');
        if (dados.alertas?.length > 0) throw Object.assign(erroDeConferencia(dados.alertas), { conferir: true });
        if (dados.transporteBloqueado) throw Object.assign(new Error(dados.transporteBloqueado), { conferir: true });
        await enviarRascunho(p, dados);
        rascunhosDoLote.current.add(p.id);
      }
      const corpo = await enviarEmissao(p);
      definirAcao(p.id, null);
      return { ok: true, corpo };
    } catch (e) {
      if (recusaPorLimite(e)) {
        definirAcao(p.id, null);
        return { ok: false, limite: true, erro: e.message };
      }
      definirAcao(p.id, { fase: 'erro', erro: e.message });
      // A conferência não é erro do Tiny: não marca a linha.
      if (!e.conferir) atualizarLinha(p.id, { erro: e.message, erroEm: new Date().toISOString() });
      return { ok: false, erro: e.message };
    }
  }

  const precisaConferir = (p) => !!p.tinyNotaId && p.status === 'rascunho_criado' && (!p.notaEmitida || !p.numeroNf);

  async function conferirNoTiny(p) {
    try {
      const corpo = await lerJson(await fetch(`/api/pedidos/${p.id}/situacao`), 'Falha ao consultar a nota no Tiny.');
      atualizarLinha(p.id, {
        notaEmitida: corpo.notaEmitida || p.notaEmitida,
        numeroNf: corpo.numeroNf ?? p.numeroNf,
      });
      const email = textoEmailFranquia(corpo.emailFranquia);
      if (email) setAviso(`Pedido ${p.name}: ${email}`);
    } catch (e) {
      definirAcao(p.id, { fase: 'erro', erro: e.message });
    }
  }

  // Todo pedido B2B (rascunho pago no Shopify) aparece, como no Fechamento de
  // Caixa do hub-rowa — inclusive o "outro", sem CNPJ reconhecido, que o
  // preview avisa antes de criar a nota.
  const visiveis = (pedidos ?? []).filter((p) => !filtros.naoEmitidas || !p.notaEmitida);

  const idsParaConferir = visiveis
    .filter((p) => precisaConferir(p) && !conferidos.current.has(p.id))
    .map((p) => p.id)
    .join(',');

  useEffect(() => {
    if (!idsParaConferir) return;
    const pendentes = visiveis.filter((p) => idsParaConferir.split(',').includes(String(p.id)));
    for (const p of pendentes) conferidos.current.add(p.id);
    (async () => {
      for (const p of pendentes) await conferirNoTiny(p);
    })();
    // Só dispara quando muda o conjunto de linhas a conferir, não a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsParaConferir]);

  return {
    pedidos,
    verErro,
    erro,
    aviso,
    setAviso,
    filtros,
    atualizarFiltro,
    limparFiltros,
    filtrosAlterados,
    buscar,
    buscaAplicada,
    carregando,
    visiveis,
    pagina,
    dia,
    diaDeHoje,
    diaCompleto,
    irParaDia,
    diaAnterior,
    diaSeguinte,
    temProxima: !!proximoCursor,
    proximaPagina,
    paginaAnterior,
    acoes,
    definirAcao,
    pedirCriacao,
    criarRascunho,
    criarEEmitir,
    emitir,
    emitirNoLote,
    avisoDeEmissao,
  };
}

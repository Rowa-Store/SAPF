'use client';

import { useEffect, useState } from 'react';
import { ITENS_POR_PAGINA } from '@/lib/constants';
import { comDesconto, descontoComMeiaNota } from '@/lib/fiscal/desconto';
import { ehMarkupHibrido, lerDescontoExtra, lerMarkup, markupDoItem, valorComMarkup } from '@/lib/fiscal/markup';
import { recalcularParcelas, temBoleto, trocarFretePix } from '@/lib/fiscal/pagamento';
import { cepDeEntrega, freteCotadoPeloShopify, freteDivergente, servicoDaFormaFrete } from '@/lib/fiscal/frete';
import { trocarTransporte } from '@/lib/fiscal/transporte';

/** O preço de varejo e o "é acessório" andam junto com o item na tela, mas
 *  não vão para o Tiny. */
function semPrecoVarejo({ preco_varejo, acessorio, ...item }) {
  return item;
}

/** Refaz o valor unitário a partir do preço do Shopify, com o markup (o do
 *  tipo do item, se for híbrido) e o desconto extra da nota. Item sem preço
 *  de varejo conhecido (valor 0 no Shopify) fica como está. */
function aplicarMarkupNoItem(item, markup, descontoExtra) {
  if (!(item.preco_varejo > 0)) return item;
  const markupItem = markupDoItem(markup, item.acessorio);
  return { ...item, valor_unitario: valorComMarkup(item.preco_varejo, markupItem, descontoExtra).toFixed(2) };
}

/** /pedidos/[id]/rascunho — grava o rascunho da nota no Tiny pela primeira vez. */
export function useIncluirRascunho(id) {
  const [dados, setDados] = useState(null);
  const [erroCarregamento, setErroCarregamento] = useState(null);
  const [pagina, setPagina] = useState(1);

  // Cópias editáveis do payload — dados/itensOriginais continuam intactos
  // para permitir "restaurar" e para montar o pedido/alertas na tela.
  const [clienteEditado, setClienteEditado] = useState(null);
  const [itensEditados, setItensEditados] = useState(null);
  const [itensOriginais, setItensOriginais] = useState(null);
  const [itensRemovidos, setItensRemovidos] = useState([]);

  // Markup em uso nos itens — começa no padrão da classificação (ou no
  // híbrido da franquia) e pode ser trocado para a nota inteira (ver markup.js).
  const [markup, setMarkup] = useState(null);
  const [markupOriginal, setMarkupOriginal] = useState(null);
  // Desconto extra em %, sobre o valor que já saiu do markup — começa em 0
  // e também vale para a nota inteira (ver markup.js).
  const [descontoExtra, setDescontoExtra] = useState(0);
  // Transporte trocado à mão (ver transporteEscolhido em transporte.js) — só
  // vale para esta nota; null = o que o preview montou.
  const [transporte, setTransporte] = useState(null);

  const [pedindoConfirmacao, setPedindoConfirmacao] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState(null);
  const [resultado, setResultado] = useState(null);
  // Conferência do cadastro dos itens na Olist (GTIN/NCM) feita pela rota —
  // vem também quando o Tiny recusa a nota.
  const [cadastroItens, setCadastroItens] = useState(null);

  const [pedindoConfirmacaoEmissao, setPedindoConfirmacaoEmissao] = useState(false);
  const [emitindo, setEmitindo] = useState(false);
  const [erroEmissao, setErroEmissao] = useState(null);
  const [emissao, setEmissao] = useState(null);

  // Reenvio da nota emitida para o e-mail da franquia (botão do aviso de
  // nota já emitida). `envioEmail`: { ok, texto } do último clique.
  const [enviandoEmail, setEnviandoEmail] = useState(false);
  const [envioEmail, setEnvioEmail] = useState(null);

  // "Marcar como boleto" (nota emitida, metafield sem boleto): põe o pedido
  // na tela /boletos. `marcadoBoleto` começa no que o preview leu.
  const [marcadoBoleto, setMarcadoBoleto] = useState(false);
  const [marcandoBoleto, setMarcandoBoleto] = useState(false);
  const [erroMarcarBoleto, setErroMarcarBoleto] = useState(null);

  // Estimativa do frete dos Correios (cotação do Hub) para o botão
  // "! frete divergente". `{ chave, estimativa }` ou `{ chave, erro }`; a
  // chave (CEP|peso|serviço) evita mostrar a cotação de outro transporte.
  const [freteEstimado, setFreteEstimado] = useState(null);

  // "Validar valores" nos pops de divergência, salvo no Supabase (ver
  // api/pedidos/[id]/validacao): { total?, frete? } com { chave, validadoPor,
  // validadoEm }. Se a diferença mudar depois (item editado, nova cotação), a
  // chave não bate e a emissão volta a pedir validação.
  const [validacoes, setValidacoes] = useState({});
  const [validando, setValidando] = useState(null);
  const [erroValidacao, setErroValidacao] = useState(null);

  useEffect(() => {
    fetch(`/api/pedidos/${id}/preview`)
      .then(async (r) => {
        const corpo = await r.json();
        if (!r.ok) throw new Error(corpo.erro ?? 'Falha ao montar o preview');
        return corpo;
      })
      .then((corpo) => {
        const precos = corpo.precosVarejo ?? [];
        const acessorios = corpo.acessorios ?? [];
        const itens = (corpo.payload?.nota_fiscal?.itens ?? []).map((i, indice) => ({
          ...i.item,
          preco_varejo: precos[indice] ?? 0,
          acessorio: Boolean(acessorios[indice]),
        }));

        setDados(corpo);
        setClienteEditado(corpo.payload?.nota_fiscal?.cliente ?? {});
        setItensEditados(itens);
        setItensOriginais(itens);
        setMarkup(corpo.markup);
        setMarkupOriginal(corpo.markup);
        setMarcadoBoleto(Boolean(corpo.boleto?.marcado));
        setValidacoes(corpo.validacoes ?? {});
      })
      .catch((e) => setErroCarregamento(e.message));
  }, [id]);

  function atualizarCliente(campo, valor) {
    setClienteEditado((atual) => ({ ...atual, [campo]: valor }));
  }

  function atualizarItem(indiceGlobal, campo, valor) {
    setItensEditados((atual) => atual.map((it, idx) => (idx === indiceGlobal ? { ...it, [campo]: valor } : it)));
  }

  function restaurarItens() {
    setItensEditados(itensOriginais);
    setItensRemovidos([]);
    setMarkup(markupOriginal);
    setDescontoExtra(0);
  }

  /**
   * Troca o markup de TODOS os itens da nota, inclusive os removidos (que
   * voltam com o markup certo se forem restaurados). Valor unitário editado à
   * mão é sobrescrito — o markup vale para a nota inteira. Um markup híbrido
   * (`{ acessorio, vestuario }`) dá a cada item o markup do tipo dele. O
   * desconto extra em uso continua valendo por cima do novo markup.
   * Devolve false quando o valor digitado não é um markup válido.
   */
  function alterarMarkup(texto) {
    const novo = ehMarkupHibrido(texto) ? texto : lerMarkup(texto);
    if (novo === null) return false;
    setMarkup(novo);
    reaplicarNosItens(novo, descontoExtra);
    return true;
  }

  /**
   * Troca o desconto extra (%) de TODOS os itens, com as mesmas regras do
   * markup: sobrescreve valor editado à mão e alcança os removidos. Vazio
   * zera o desconto. Devolve false quando o valor não é um percentual válido.
   */
  function alterarDescontoExtra(texto) {
    const novo = lerDescontoExtra(texto);
    if (novo === null) return false;
    setDescontoExtra(novo);
    reaplicarNosItens(markup, novo);
    return true;
  }

  function reaplicarNosItens(novoMarkup, novoDesconto) {
    setItensEditados((atual) => atual.map((it) => aplicarMarkupNoItem(it, novoMarkup, novoDesconto)));
    setItensRemovidos((atual) => atual.map((it) => aplicarMarkupNoItem(it, novoMarkup, novoDesconto)));
  }

  function removerItem(indiceGlobal) {
    const item = itensEditados[indiceGlobal];
    if (!item) return;
    setItensEditados((atual) => atual.filter((_, idx) => idx !== indiceGlobal));
    setItensRemovidos((atual) => [...atual, item]);
  }

  /** Devolve um item removido para a lista de itens da nota. */
  function restaurarItemRemovido(indice) {
    const item = itensRemovidos[indice];
    if (!item) return;
    setItensRemovidos((atual) => atual.filter((_, idx) => idx !== indice));
    setItensEditados((atual) => [...atual, item]);
  }

  /** Caixa "frete pago por PIX": tira o frete da parcela de PIX e põe no
   *  boleto, ou o contrário (ver trocarFretePix). Os valores das parcelas
   *  são refeitos no envio, por recalcularParcelas. */
  function alternarFretePix(fretePorPix) {
    setDados((atual) => ({
      ...atual,
      payload: {
        ...atual.payload,
        nota_fiscal: trocarFretePix(atual.payload.nota_fiscal, { classificacao: atual.classificacao, fretePorPix }),
      },
    }));
  }

  async function confirmarInclusao() {
    setEnviando(true);
    setErroEnvio(null);
    try {
      // As parcelas (franquia com boleto) foram calculadas sobre o total do
      // pedido original — se itens foram editados ou removidos aqui, os
      // valores precisam ser refeitos antes de enviar.
      const notaFiscal = transporte
        ? trocarTransporte(dados.payload.nota_fiscal, transporte.bloco)
        : dados.payload.nota_fiscal;
      // Meia nota: a metade depende do total dos itens, então o desconto
      // também é refeito (ver desconto.js).
      const payload = {
        nota_fiscal: recalcularParcelas(
          {
            ...comDesconto(notaFiscal, valorDesconto),
            cliente: clienteEditado,
            itens: itensEditados.map((it) => ({
              item: {
                ...semPrecoVarejo(it),
                quantidade: Number(it.quantidade || 0),
                valor_unitario: Number(it.valor_unitario || 0).toFixed(2),
              },
            })),
          },
          totalNota
        ),
      };

      const resposta = await fetch(`/api/pedidos/${id}/rascunho`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload,
          classificacao: dados.classificacao,
          orderName: dados.pedido.name,
          confirmacaoTeste: true,
          // Pedido que já tem rascunho: o novo entra no lugar dele (ver a rota).
          substituir: Boolean(dados.jaProcessado),
        }),
      });

      const corpo = await resposta.json();
      if (corpo.cadastroItens) setCadastroItens(corpo.cadastroItens);
      if (!resposta.ok) throw new Error(corpo.erro ?? 'O Tiny recusou a inclusão.');
      setResultado(corpo);
      setPedindoConfirmacao(false);
    } catch (e) {
      setErroEnvio(e.message);
    } finally {
      setEnviando(false);
    }
  }

  /** Emite o último rascunho do pedido — a rota lê o id da nota do Supabase,
   *  então o que vai é o que está no Tiny, não o que está editado na tela. */
  async function confirmarEmissao() {
    if (divergenciaPendente) return;
    setEmitindo(true);
    setErroEmissao(null);
    try {
      const resposta = await fetch(`/api/pedidos/${id}/emitir`, { method: 'POST' });
      const corpo = await resposta.json();
      if (!resposta.ok) throw new Error(corpo.erro ?? 'O Tiny recusou a emissão.');
      setEmissao(corpo);
      setPedindoConfirmacaoEmissao(false);
    } catch (e) {
      setErroEmissao(e.message);
    } finally {
      setEmitindo(false);
    }
  }

  async function enviarEmailNota() {
    setEnviandoEmail(true);
    setEnvioEmail(null);
    try {
      const resposta = await fetch(`/api/pedidos/${id}/email`, { method: 'POST' });
      const corpo = await resposta.json();
      if (!resposta.ok) throw new Error(corpo.erro ?? 'A nota não foi enviada.');
      setEnvioEmail({ ok: true, texto: `DANFE e XML enviados para ${corpo.para}.` });
    } catch (e) {
      setEnvioEmail({ ok: false, texto: e.message });
    } finally {
      setEnviandoEmail(false);
    }
  }

  /** Marca (ou desmarca) o pedido como boleto — ver api/boletos/[id]. */
  async function alternarBoleto() {
    setMarcandoBoleto(true);
    setErroMarcarBoleto(null);
    try {
      const resposta = await fetch(`/api/boletos/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderName: dados.pedido.name, marcadoBoleto: !marcadoBoleto }),
      });
      const corpo = await resposta.json();
      if (!resposta.ok) throw new Error(corpo.erro ?? 'Não foi possível marcar como boleto.');
      setMarcadoBoleto(corpo.marcadoBoleto);
    } catch (e) {
      setErroMarcarBoleto(e.message);
    } finally {
      setMarcandoBoleto(false);
    }
  }

  const carregado = Boolean(dados && itensEditados);
  const totalPaginas = carregado ? Math.max(1, Math.ceil(itensEditados.length / ITENS_POR_PAGINA)) : 1;
  const inicioPagina = (pagina - 1) * ITENS_POR_PAGINA;
  const itensDaPagina = carregado
    ? itensEditados.map((item, indiceGlobal) => ({ item, indiceGlobal })).slice(inicioPagina, inicioPagina + ITENS_POR_PAGINA)
    : [];
  const totalNota = carregado
    ? itensEditados.reduce((soma, it) => soma + Number(it.valor_unitario || 0) * Number(it.quantidade || 0), 0)
    : 0;
  // O Tiny fecha a nota em itens + frete − desconto; antes da metade da meia
  // nota, é esse valor que precisa bater com o total do pedido no Shopify.
  // Diferença de até 1 centavo é arredondamento e não conta.
  const totalShopify = dados?.pedido?.resumoShopify?.total;
  const meiaNota = Boolean(dados?.meiaNota);
  const frete = carregado ? Number(dados.pedido.valorFrete ?? 0) : 0;
  const descontoPedido = carregado ? Number(dados.pedido.descontoPedido ?? dados.pedido.valorDesconto ?? 0) : 0;
  const valorDesconto = descontoComMeiaNota({ desconto: descontoPedido, totalItens: totalNota, frete, meiaNota });
  const totalCheio = totalNota + frete - descontoPedido;
  const totalComDesconto = carregado ? totalNota + frete - valorDesconto : 0;
  const totalDivergente = carregado && totalShopify != null && Math.abs(totalCheio - totalShopify) > 0.01;
  // Escolher o transporte à mão resolve o metafield que não casou com o cadastro.
  const transporteBloqueado = transporte ? null : (dados?.transporteBloqueado ?? null);
  const notaFiscalNaTela =
    carregado && transporte ? trocarTransporte(dados.payload.nota_fiscal, transporte.bloco) : dados?.payload?.nota_fiscal;
  // Frete divergente: só com Correios na nota, peso resolvido e CEP de
  // entrega. Falha na cotação esconde o botão — nunca bloqueia a nota.
  const pesoKgNota = dados?.peso?.kg ?? null;
  const cepEntrega = cepDeEntrega(dados?.pedido?.shippingAddress);
  const servicoFrete = servicoDaFormaFrete(notaFiscalNaTela?.forma_frete);
  const viaCorreios = notaFiscalNaTela?.forma_envio === 'C';
  // Frete cotado pelo próprio Shopify nos Correios: o cobrado já é a cotação,
  // não há o que conferir — nem chama o Hub.
  const freteDoShopify = carregado && freteCotadoPeloShopify(dados.pedido.linhaFrete);
  const chaveFrete =
    carregado && viaCorreios && !freteDoShopify && pesoKgNota && cepEntrega
      ? `${cepEntrega}|${pesoKgNota}|${servicoFrete}`
      : null;
  useEffect(() => {
    if (!chaveFrete) return;
    let cancelado = false;
    const [cep, pesoKg, servico] = chaveFrete.split('|');
    fetch(`/api/pedidos/${id}/frete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cep, pesoKg: Number(pesoKg), servico }),
    })
      .then(async (r) => {
        const corpo = await r.json().catch(() => ({}));
        if (!r.ok || !corpo.estimativa) throw new Error(corpo.erro ?? `HTTP ${r.status}`);
        return corpo.estimativa;
      })
      .then((estimativa) => !cancelado && setFreteEstimado({ chave: chaveFrete, estimativa }))
      .catch((e) => {
        console.error('[frete] Não foi possível estimar o frete:', e.message);
        if (!cancelado) setFreteEstimado({ chave: chaveFrete, erro: e.message });
      });
    return () => {
      cancelado = true;
    };
  }, [id, chaveFrete]);
  const estimativaFrete = freteEstimado?.chave === chaveFrete ? freteEstimado.estimativa ?? null : null;
  const erroEstimativaFrete = Boolean(chaveFrete && freteEstimado?.chave === chaveFrete && freteEstimado.erro);
  const { divergente: freteDivergenteNaTela, diferenca: diferencaFrete } = freteDivergente({
    formaEnvio: notaFiscalNaTela?.forma_envio,
    pesoKg: pesoKgNota,
    cobrado: frete,
    estimado: estimativaFrete?.price ?? null,
    fonte: estimativaFrete?.source,
  });

  // Divergência só libera a emissão depois de "Validar valores" no pop.
  const chaveDivergenciaTotal = totalDivergente ? (totalCheio - totalShopify).toFixed(2) : null;
  const chaveDivergenciaFrete = freteDivergenteNaTela ? `${chaveFrete}|${Number(diferencaFrete ?? 0).toFixed(2)}` : null;
  const totalFoiValidado = !chaveDivergenciaTotal || validacoes.total?.chave === chaveDivergenciaTotal;
  const freteFoiValidado = !chaveDivergenciaFrete || validacoes.frete?.chave === chaveDivergenciaFrete;
  const divergenciaPendente = !totalFoiValidado || !freteFoiValidado;

  /** Salva o "Validar valores" do pop; devolve true se gravou. */
  async function validar(tipo, chave) {
    if (!chave) return false;
    setValidando(tipo);
    setErroValidacao(null);
    try {
      const resposta = await fetch(`/api/pedidos/${id}/validacao`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo, chave, orderName: dados?.pedido?.name }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok) throw new Error(corpo.erro ?? 'Não foi possível salvar a validação.');
      setValidacoes((atual) => ({ ...atual, [tipo]: corpo }));
      return true;
    } catch (e) {
      setErroValidacao({ tipo, mensagem: e.message });
      return false;
    } finally {
      setValidando(null);
    }
  }
  const validarTotal = () => validar('total', chaveDivergenciaTotal);
  const validarFrete = () => validar('frete', chaveDivergenciaFrete);

  const itensForamEditados = carregado ? JSON.stringify(itensEditados) !== JSON.stringify(itensOriginais) : false;
  // Já ter rascunho não bloqueia: o Tiny às vezes acusa duplicidade e a saída
  // é reenviar com uma alteração mínima. Nota emitida, sim.
  const podeIncluir =
    carregado && !dados.notaEmitida && !enviando && !resultado && !emissao && itensEditados.length > 0;
  // Emitir pede um rascunho já gravado no Tiny: o que acabou de ser incluído
  // aqui ou o que o pedido já tinha.
  const podeEmitir = carregado && !dados.notaEmitida && !emissao && Boolean(resultado || dados.jaProcessado);
  // Só nota emitida, e só quando o metafield já não põe o pedido nos boletos.
  const podeMarcarBoleto =
    carregado && Boolean(dados.notaEmitida || emissao) && Boolean(dados.boleto) && !dados.boleto.pelaForma;

  // A caixa do frete por PIX só aparece em nota de boleto com frete, antes
  // de o rascunho ir para o Tiny.
  const podeTrocarFretePix =
    carregado &&
    !resultado &&
    !dados.notaEmitida &&
    temBoleto(dados.payload?.nota_fiscal) &&
    Number(dados.payload?.nota_fiscal?.valor_frete ?? 0) > 0;

  return {
    dados,
    podeTrocarFretePix,
    alternarFretePix,
    erroCarregamento,
    pagina,
    setPagina,
    clienteEditado,
    pedindoConfirmacao,
    setPedindoConfirmacao,
    enviando,
    erroEnvio,
    resultado,
    cadastroItens,
    carregado,
    totalPaginas,
    itensDaPagina,
    totalNota,
    totalComDesconto,
    totalCheio,
    descontoPedido,
    valorDesconto,
    meiaNota,
    totalShopify,
    totalDivergente,
    itensForamEditados,
    podeIncluir,
    itensRemovidos,
    markup,
    markupOriginal,
    alterarMarkup,
    descontoExtra,
    alterarDescontoExtra,
    transporte,
    setTransporte,
    transporteBloqueado,
    notaFiscalNaTela,
    atualizarCliente,
    atualizarItem,
    removerItem,
    restaurarItemRemovido,
    restaurarItens,
    confirmarInclusao,
    podeEmitir,
    pedindoConfirmacaoEmissao,
    setPedindoConfirmacaoEmissao,
    emitindo,
    erroEmissao,
    emissao,
    confirmarEmissao,
    enviandoEmail,
    envioEmail,
    enviarEmailNota,
    podeMarcarBoleto,
    marcadoBoleto,
    marcandoBoleto,
    erroMarcarBoleto,
    alternarBoleto,
    estimativaFrete,
    erroEstimativaFrete,
    freteDivergente: freteDivergenteNaTela,
    diferencaFrete,
    cepEntrega,
    totalFoiValidado,
    freteFoiValidado,
    divergenciaPendente,
    validarTotal,
    validarFrete,
    validacoes,
    validando,
    erroValidacao,
  };
}

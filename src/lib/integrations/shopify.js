// Integração real com a Shopify Admin GraphQL API.
//
// Este arquivo é a única porta de entrada para os dados de pedido. As páginas e
// os outros módulos só conhecem `listarPedidosRecentes` e `obterPedidoCompleto`.

import { paraGid } from '../utils.js';

/**
 * POST genérico na Admin GraphQL API. Trata erros de rede, de GraphQL e userErrors.
 */
export async function shopifyGraphQL(query, variables = {}) {
  const dominio = process.env.SHOPIFY_STORE_DOMAIN;
  const token = process.env.SHOPIFY_API_TOKEN;
  const versao = process.env.SHOPIFY_API_VERSION;

  if (!dominio || !token || !versao) {
    throw new Error('Uma ou mais variáveis de ambiente do Shopify não configuradas.');
  }

  const url = `https://${dominio}/admin/api/${versao}/graphql.json`;

  let resposta;
  try {
    resposta = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
      },
      body: JSON.stringify({ query, variables }),
      // Sem isso, o Next.js guarda a resposta no Data Cache (em disco,
      // sobrevive a restart) e pedidos novos somem da lista até o cache
      // expirar sozinho — `dynamic = 'force-dynamic'` na rota não é
      // suficiente. Mesmo problema já documentado em lib/db.js.
      cache: 'no-store',
    });
  } catch (erro) {
    throw new Error(`Falha de rede ao chamar o Shopify: ${erro.message}`);
  }

  if (!resposta.ok) {
    throw new Error(`Shopify respondeu ${resposta.status} ${resposta.statusText}.`);
  }

  const dados = await resposta.json();

  if (dados.errors?.length) {
    throw new Error(`Erro de GraphQL no Shopify: ${dados.errors.map((e) => e.message).join('; ')}`);
  }

  // userErrors aparecem dentro de mutations; varremos o primeiro nível.
  for (const valor of Object.values(dados.data ?? {})) {
    if (valor?.userErrors?.length) {
      throw new Error(`Shopify recusou a operação: ${valor.userErrors.map((e) => e.message).join('; ')}`);
    }
  }

  return dados.data;
}

/** Query do pedido completo. `cursor` controla a paginação dos itens. */
export const QUERY_PEDIDO_COMPLETO = `
query PedidoAtacado($id: ID!, $cursor: String) {
  order(id: $id) {
    id name createdAt note sourceName
    customAttributes { key value }
    currentShippingPriceSet { shopMoney { amount } }
    currentSubtotalLineItemsQuantity
    currentSubtotalPriceSet      { shopMoney { amount } }
    currentCartDiscountAmountSet { shopMoney { amount } }
    currentTotalDiscountsSet { shopMoney { amount } }
    currentTotalTaxSet       { shopMoney { amount } }
    currentTotalPriceSet     { shopMoney { amount } }
    totalReceivedSet         { shopMoney { amount } }
    # source "Correios" / code "correios_03220": frete cotado pelo próprio
    # Shopify nos Correios (ver freteCotadoPeloShopify em fiscal/frete.js).
    shippingLine { title source code }
    totalWeight
    customer {
      id displayName email phone
      # CNPJ do cadastro do cliente — fonte do documento (ver classificacao.js).
      cnpj: metafield(namespace: "custom", key: "cnpj") { value }
    }
    billingAddress  { company address1 address2 city provinceCode zip }
    shippingAddress { company address1 address2 city provinceCode zip }
    discountApplications(first: 20) {
      nodes {
        targetSelection
        ... on DiscountCodeApplication { code value { ... on PricingPercentageValue { percentage } } }
        ... on ManualDiscountApplication { title value { ... on PricingPercentageValue { percentage } } }
        ... on AutomaticDiscountApplication { title }
      }
    }
    lineItems(first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        sku title quantity variantTitle
        variant { selectedOptions { name value } }
        product { productType }
        originalUnitPriceSet   { shopMoney { amount } }
        discountedUnitPriceSet { shopMoney { amount } }
      }
    }
  }
}`;

export const QUERY_PEDIDOS_RECENTES = `
query PedidosRecentes($limite: Int!, $cursor: String, $busca: String!) {
  orders(first: $limite, after: $cursor, sortKey: CREATED_AT, reverse: true, query: $busca) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt tags sourceName
      events(first: 5, sortKey: CREATED_AT) { nodes { message ... on BasicEvent { action } } }
      currentTotalPriceSet { shopMoney { amount } }
      note
      customAttributes { key value }
      transportadora: metafield(namespace: "custom", key: "transportadora") { value }
      primeiroItem: lineItems(first: 1) { nodes { product { productType } } }
      customer {
        id displayName email
        # CNPJ do cadastro do cliente — fonte do documento (ver classificacao.js).
        cnpj: metafield(namespace: "custom", key: "cnpj") { value }
      }
      billingAddress  { company address1 address2 city provinceCode zip }
      shippingAddress { company address1 address2 city provinceCode zip }
    }
  }
}`;


/** Usuários do Shopify que viram pedido de atacado — manter igual a STAFF_ATACADO do hub-rowa. */
const STAFF_ATACADO = ['Michelle Kimura', 'Nicole Schneider', 'Joadson Nascimento Santos'].map((n) => n.toLowerCase());

/**
 * Quem converteu o rascunho em pedido, lido do evento "placed" da timeline
 * ("Fulano created this order for X from draft order #D123."). O campo
 * staffMember exige escopo read_users + plano Plus/Advanced.
 */
function convertidoPor(pedido) {
  const placed = (pedido.events?.nodes ?? []).find((e) => e.action === 'placed');
  return placed?.message.match(/^(.+?) created this order\b/)?.[1]?.trim() ?? null;
}

function viradoPeloAtacado(pedido) {
  return STAFF_ATACADO.includes(convertidoPor(pedido._bruto)?.toLowerCase());
}

/**
 * De onde vêm os pedidos de cada tela: `filtro` vai na busca do Shopify e
 * `aceita` confere cada pedido depois, porque nem tudo dá para buscar.
 *
 *   - atacado (/pedidos): mesma regra do alerta de atacado (hub-rowa, webhook
 *     shopify/atacado) — só pedido criado a partir de pedido rascunho e
 *     convertido por alguém da staff de atacado. Compra da loja online com
 *     CNPJ no checkout não é atacado, nem rascunho virado por outra equipe
 *     (troca do SAC, por exemplo).
 *   - varejo (/varejo): pedido da loja online (`sourceName` "web"). Ficam de
 *     fora o PDV das lojas físicas (iGluPOS, que já emite NFC-e) e os
 *     rascunhos. A busca do Shopify por `source_name:web` deixa passar
 *     rascunho, por isso a conferência pelo `sourceName`.
 */
export const CANAIS = {
  atacado: {
    filtro: 'financial_status:paid AND source_name:shopify_draft_order',
    aceita: viradoPeloAtacado,
  },
  varejo: {
    filtro: 'financial_status:paid AND source_name:web',
    aceita: (pedido) => pedido._bruto.sourceName === 'web',
  },
};

/** Aspas para a sintaxe de busca do Shopify (termos com espaço, "#", etc.). */
function entreAspas(termo) {
  return `"${String(termo).replace(/["\\]/g, '')}"`;
}

/**
 * Monta o `query` da busca de pedidos. `termos` são textos livres: número
 * curto vira nº do pedido (`name:#1024`); o resto (cliente, e-mail) o
 * Shopify procura nos campos padrão. `nomes`
 * são nºs de pedido exatos (ex.: vindos de uma busca por nº da NF). Qualquer
 * um que casar entra (OR); sem nenhum, só os pagos.
 */
function montarBusca({ filtro, termos = [], nomes = [], periodo = null }) {
  const partes = [
    ...termos.map((t) => (/^#?\d{1,8}$/.test(t) ? `name:${entreAspas(t.startsWith('#') ? t : `#${t}`)}` : entreAspas(t))),
    ...nomes.map((n) => `name:${entreAspas(n)}`),
  ];
  // `periodo` (ISO em UTC) recorta por data de criação — ver listarPedidosDoDia.
  const base = periodo
    ? `${filtro} AND created_at:>=${periodo.inicio} AND created_at:<${periodo.fim}`
    : filtro;
  if (partes.length === 0) return base;
  return `${base} AND (${partes.join(' OR ')})`;
}

/**
 * Uma página da lista de pedidos do `canal` (ver CANAIS), mais recentes
 * primeiro. Paginada por cursor no próprio Shopify: pedir tudo de uma vez
 * (com os metafields de cada cliente) deixava a consulta pesada e a tela
 * lenta. O `aceita` do canal é aplicado aqui — o Shopify não busca por quem
 * converteu —, então uma página pode vir com menos pedidos que o `limite`.
 */
export async function listarPedidosRecentes({ canal = 'atacado', ...opcoes } = {}) {
  const pagina = await paginaDePedidos({ ...opcoes, filtro: CANAIS[canal].filtro });
  return { ...pagina, pedidos: pagina.pedidos.filter(CANAIS[canal].aceita) };
}

/** Página do Shopify sem o `aceita` do canal. */
async function paginaDePedidos({ filtro, limite = 50, cursor = null, termos, nomes, periodo } = {}) {
  const dados = await shopifyGraphQL(QUERY_PEDIDOS_RECENTES, {
    limite,
    cursor,
    busca: montarBusca({ filtro, termos, nomes, periodo }),
  });
  const pedidos = dados.orders?.nodes ?? [];

  return {
    pageInfo: dados.orders?.pageInfo ?? { hasNextPage: false, endCursor: null },
    pedidos: pedidos.map((pedido) => ({
      id: pedido.id,
      name: pedido.name,
      createdAt: pedido.createdAt,
      cliente: pedido.customer?.displayName ?? 'Sem cliente',
      total: Number(pedido.currentTotalPriceSet?.shopMoney?.amount ?? 0),
      tags: pedido.tags ?? [],
      // Metafield custom.transportadora (ou o atributo do pedido com essa
      // chave, como no preview) — a lista avisa quando não está no cadastro.
      transporteInformado:
        pedido.transportadora?.value ??
        (pedido.customAttributes ?? []).find((a) => a.key?.toLowerCase() === 'transportadora')?.value ??
        '',
      // O pedido inteiro vai junto para a classificação rodar sem uma segunda
      // consulta.
      _bruto: pedido,
    })),
  };
}

const QUERY_TIPOS_DOS_ITENS = `
query TiposDosItens($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Order {
      id
      lineItems(first: 100) { nodes { product { productType } } }
    }
  }
}`;

// Cada pedido pede até 100 itens, o que pesa no custo da consulta — poucos
// pedidos por chamada para não passar do limite de custo do Shopify.
const PEDIDOS_POR_CONSULTA_DE_TIPOS = 4;

/**
 * Tipo de produto de cada item (até os 100 primeiros) dos pedidos `ids`, no
 * formato `{ [gid]: string[] }`. A lista de pedidos só traz o primeiro item;
 * isto é para quem precisa olhar todos (a marca de acessórios da franquia).
 */
export async function tiposDosItens(ids) {
  const resultado = {};
  for (let i = 0; i < ids.length; i += PEDIDOS_POR_CONSULTA_DE_TIPOS) {
    const dados = await shopifyGraphQL(QUERY_TIPOS_DOS_ITENS, {
      ids: ids.slice(i, i + PEDIDOS_POR_CONSULTA_DE_TIPOS),
    });
    for (const pedido of dados.nodes ?? []) {
      if (!pedido?.id) continue;
      resultado[pedido.id] = (pedido.lineItems?.nodes ?? []).map((l) => l.product?.productType ?? '');
    }
  }
  return resultado;
}

const QUERY_METAFIELDS_DE_PAGAMENTO = `
query MetafieldsDePagamento($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Order {
      id
      metafields(namespace: "custom", first: 20) { nodes { key value } }
    }
  }
}`;

// 20 metafields por pedido: 25 pedidos ficam dentro do limite de custo.
const PEDIDOS_POR_CONSULTA_DE_PAGAMENTO = 25;

/**
 * Texto da forma de pagamento (metafield `custom.metodo_pagamento`) de cada
 * pedido `ids`, no formato `{ [gid]: string }`. A chave é comparada sem
 * diferenciar maiúsculas, como no preview: é cadastrada à mão e a grafia
 * varia. Sem o metafield, vale o atributo do pedido com a mesma chave
 * (`atributos`: `{ [gid]: customAttributes }`, já lidos na lista).
 */
export async function metodosDePagamento(ids, atributos = {}) {
  const resultado = {};
  const doAtributo = (id) =>
    (atributos[id] ?? []).find((a) => a.key?.toLowerCase() === 'metodo_pagamento')?.value ?? '';
  for (let i = 0; i < ids.length; i += PEDIDOS_POR_CONSULTA_DE_PAGAMENTO) {
    const dados = await shopifyGraphQL(QUERY_METAFIELDS_DE_PAGAMENTO, {
      ids: ids.slice(i, i + PEDIDOS_POR_CONSULTA_DE_PAGAMENTO),
    });
    for (const pedido of dados.nodes ?? []) {
      if (!pedido?.id) continue;
      const metafield = (pedido.metafields?.nodes ?? []).find((m) => m.key?.toLowerCase() === 'metodo_pagamento');
      resultado[pedido.id] = metafield?.value || doAtributo(pedido.id);
    }
  }
  return resultado;
}

// Trava contra laço sem fim: 20 páginas de 50 = 1000 pedidos num dia só.
const MAXIMO_PAGINAS_DO_DIA = 20;

/**
 * Todos os pedidos de um dia, mais recentes primeiro. `periodo` vem de
 * intervaloDoDia (lib/datas.js). O Shopify devolve no máximo uma página por
 * chamada, então percorre as páginas até o fim do dia.
 *
 * O recorte também é conferido aqui pela data de criação: se a busca do
 * Shopify deixar passar pedido de outro dia, ele não entra na lista. Como as
 * páginas vêm do mais novo para o mais antigo, para de ler assim que passa
 * do início do dia.
 */
export async function listarPedidosDoDia({ periodo, limitePorPagina = 50, canal = 'atacado' }) {
  const { filtro, aceita } = CANAIS[canal];
  const inicio = Date.parse(periodo.inicio);
  const fim = Date.parse(periodo.fim);
  const pedidos = [];
  let cursor = null;
  for (let pagina = 0; pagina < MAXIMO_PAGINAS_DO_DIA; pagina += 1) {
    // Página sem o `aceita` do canal: o fim do dia se acha pelo último pedido
    // da página, seja de quem for.
    const resultado = await paginaDePedidos({ filtro, limite: limitePorPagina, cursor, periodo });
    const criados = resultado.pedidos.map((p) => ({ p, em: Date.parse(p.createdAt) }));
    pedidos.push(
      ...criados.filter(({ p, em }) => em >= inicio && em < fim && aceita(p)).map(({ p }) => p)
    );

    const passouDoDia = criados.length > 0 && criados[criados.length - 1].em < inicio;
    if (!resultado.pageInfo.hasNextPage || passouDoDia) return { pedidos, completo: true };
    cursor = resultado.pageInfo.endCursor;
  }
  return { pedidos, completo: false };
}

/**
 * Pedido completo, com TODOS os itens. Pagina `lineItems` até `hasNextPage === false`.
 */
export async function obterPedidoCompleto(orderId) {
  const gid = paraGid(orderId);
  const itens = [];
  let cursor = null;
  let temProximaPagina = true;
  let pedido = null;
  let paginasLidas = 0;

  while (temProximaPagina) {
    const dados = await shopifyGraphQL(QUERY_PEDIDO_COMPLETO, { id: gid, cursor });
    if (!dados.order) throw new Error(`Pedido ${gid} não encontrado no Shopify.`);
    pedido = dados.order;
    itens.push(...pedido.lineItems.nodes);
    temProximaPagina = pedido.lineItems.pageInfo.hasNextPage;
    cursor = pedido.lineItems.pageInfo.endCursor;
    paginasLidas += 1;
  }

  return { ...pedido, lineItems: itens, paginasLidas };
}

const QUERY_RASCUNHOS = `
query Rascunhos($limite: Int!, $cursor: String, $busca: String!) {
  draftOrders(first: $limite, after: $cursor, sortKey: UPDATED_AT, reverse: true, query: $busca) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name status createdAt
      customer { displayName }
      order { name displayFulfillmentStatus cancelledAt }
      lineItems(first: 250) { nodes { title variantTitle quantity product { title } } }
    }
  }
}`;

const QUERY_PEDIDOS_COM_ITENS = `
query PedidosComItens($busca: String!) {
  orders(first: 100, query: $busca) {
    nodes {
      name createdAt displayFulfillmentStatus cancelledAt
      customer { displayName }
      events(first: 5, sortKey: CREATED_AT) { nodes { message ... on BasicEvent { action } } }
      lineItems(first: 250) { nodes { title variantTitle currentQuantity product { title } } }
    }
  }
}`;

const resumoDoPedido = (o) => ({
  nome: o.name,
  enviado: o.displayFulfillmentStatus === 'FULFILLED',
  cancelado: !!o.cancelledAt,
});

const itemDoRelatorio = (l, quantidade) => ({ produto: l.product?.title ?? l.title, tamanho: l.variantTitle ?? '', quantidade });

/** Rascunho no formato do relatório de peças em rascunhos (/pecas). */
function resumirRascunho(r) {
  return {
    nome: r.name,
    // OPEN ou INVOICE_SENT: ainda não virou pedido.
    aberto: r.status !== 'COMPLETED',
    criado: r.createdAt,
    cliente: r.customer?.displayName ?? '',
    pedido: r.order ? resumoDoPedido(r.order) : null,
    itens: r.lineItems.nodes.map((l) => itemDoRelatorio(l, l.quantity)),
  };
}

/** Rascunho de onde o pedido veio, lido do evento "placed" ("… from draft order <a …>#D123</a>."). */
function rascunhoDeOrigem(pedido) {
  const placed = (pedido.events?.nodes ?? []).find((e) => e.action === 'placed');
  return placed?.message.match(/from draft order\b.*?(#D\d+)/i)?.[1] ?? null;
}

/**
 * Uma página dos pedidos rascunho criados desde `desde` (instante ISO, UTC),
 * de qualquer status, com os itens e o pedido em que cada um virou. Para o
 * relatório de peças em rascunhos (/pecas).
 */
export async function paginaDeRascunhos({ desde, cursor = null, limite = 100 }) {
  const dados = await shopifyGraphQL(QUERY_RASCUNHOS, { limite, cursor, busca: `created_at:>='${desde}'` });
  const { nodes = [], pageInfo } = dados.draftOrders ?? {};
  return {
    rascunhos: nodes.map(resumirRascunho),
    proximo: pageInfo?.hasNextPage ? pageInfo.endCursor : null,
  };
}

/**
 * Os rascunhos ("#D123") e pedidos ("#123") pelos números, no mesmo formato
 * de `paginaDeRascunhos`. O pedido vem com os itens dele (quantidade atual,
 * já descontado o que foi removido) e o rascunho de onde veio, quando veio
 * de um. Pedido cujo rascunho também foi pedido aparece uma vez só, pelo
 * rascunho. `naoAchados`: os números que não existem no Shopify.
 */
export async function rascunhosPorNumero(numeros) {
  const rascunhos = numeros.filter((n) => /^#D\d+$/.test(n));
  const pedidos = numeros.filter((n) => /^#\d+$/.test(n));
  const achados = [];

  // A busca de rascunho do Shopify não aceita `name:`; o texto livre acha o
  // número, mas também os que começam igual (#D4892 traz #D48921) — fica só o exato.
  let cursor = null;
  do {
    if (!rascunhos.length) break;
    const dados = await shopifyGraphQL(QUERY_RASCUNHOS, { limite: 100, cursor, busca: rascunhos.join(' OR ') });
    const { nodes = [], pageInfo } = dados.draftOrders ?? {};
    achados.push(...nodes.filter((r) => rascunhos.includes(r.name)).map(resumirRascunho));
    cursor = pageInfo?.hasNextPage ? pageInfo.endCursor : null;
  } while (cursor);

  if (pedidos.length) {
    const dados = await shopifyGraphQL(QUERY_PEDIDOS_COM_ITENS, {
      busca: pedidos.map((n) => `name:${entreAspas(n)}`).join(' OR '),
    });
    const pelosRascunhos = new Set(achados.map((r) => r.pedido?.nome).filter(Boolean));
    for (const o of dados.orders?.nodes ?? []) {
      if (!pedidos.includes(o.name) || pelosRascunhos.has(o.name)) continue;
      achados.push({
        nome: rascunhoDeOrigem(o) ?? '',
        aberto: false,
        criado: o.createdAt,
        cliente: o.customer?.displayName ?? '',
        pedido: resumoDoPedido(o),
        itens: o.lineItems.nodes.map((l) => itemDoRelatorio(l, l.currentQuantity)).filter((i) => i.quantidade > 0),
      });
    }
  }

  const vistos = new Set(achados.flatMap((r) => [r.nome, r.pedido?.nome]));
  return { rascunhos: achados, naoAchados: numeros.filter((n) => !vistos.has(n)) };
}

/** Ping usado pelo /api/saude. */
export async function verificarShopify() {
  const dados = await shopifyGraphQL(QUERY_PEDIDOS_RECENTES, { limite: 1, busca: CANAIS.atacado.filtro });
  const pedidos = dados.orders?.nodes ?? [];

  return {
    servico: 'Shopify',
    ok: true,
    modo: 'real',
    detalhe: `Conectado a ${process.env.SHOPIFY_STORE_DOMAIN}. ${pedidos.length} pedido(s) recente(s) encontrado(s).`,
  };
}

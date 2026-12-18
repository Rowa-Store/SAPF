// montarLote.js — o núcleo da importação de produtos para franquias: das
// notas extraídas (XML/PDF), dos preços do Shopify e da exportação de
// produtos da conta Olist da franquia, monta as linhas da planilha de
// importação da Olist (pai "V" + variações "S"), separadas em vestuário e
// acessórios, e tudo o que precisa de revisão.
//
// Porte fiel de main() do montar_planilha.py (docs/referencia-danfe-olist),
// na mesma ordem de decisão. O que é novo em relação ao script está marcado
// com [MELHORIA]:
//   - custo líquido do desconto da nota (vDesc), com rateio quando o desconto
//     só aparece no total; o frete não entra no custo;
//   - item muito mais barato que o mesmo SKU em outra nota (brinde) pode
//     ficar fora do custo médio;
//   - descrição corrigida por SKU (sku_ajustes) antes de tudo;
//   - SKU fora do Shopify ou com preço 0: preço de outro SKU do mesmo modelo
//     com o mesmo custo, depois o preço manual, depois custo × markup;
//   - alerta de preço de venda ≤ custo × 1,1 (produto em liquidação);
//   - conflito de SKU com espaço pode virar "usar o SKU que já existe";
//   - nenhum pai com duas variações iguais (bloqueia a geração);
//   - planilha de inventário para os SKUs que já existem na conta.
//
// Sem I/O: recebe objetos e devolve objetos. A rota e a tela cuidam do resto.

import { CATS, NOME_CAT, carregarCategorias, classificar } from './categoria.js';
import { RE_TAM_SKU, chaveModelo, limparDescricao, slugSku } from './descricao.js';
import { PREFIXOS_COM_ESPACO, resolverSku } from './sku.js';
import { arred, brl, contar, fmtNcm, lcp, maisComum, moda, norm } from './util.js';

/** Correções conhecidas (seed da tabela sku_ajustes do prompt). */
export const AJUSTES_PADRAO = {
  prefixosComEspaco: PREFIXOS_COM_ESPACO,
  // SKU (sem espaços) → descrição certa
  descricoes: { '7774778863427': 'Meia Canelada Rowa - Marrom e Branco' },
  // padrão do SKU (* no fim = qualquer final) → preço de venda, enquanto o Shopify estiver com R$ 0,00
  precosManuais: [{ padrao: 'YA-001122*', preco: 369.9 }],
};

const COLS_FIXAS = {
  Situação: 'Ativo',
  'Sob encomenda': 'Não',
  'Controlar lotes': 'Não',
  'Permitir inclusão nas vendas': 'Sim',
  Unidade: 'Un',
};

/** Valor unitário abaixo desta fração do maior do mesmo SKU = provável brinde. */
const FRACAO_BRINDE = 0.5;
/** Preço de venda até custo × isto = produto em liquidação no Shopify. */
const FATOR_LIQUIDACAO = 1.1;

/** Assinatura que acusa a mesma venda faturada duas vezes. */
export function assinaturaNota(n) {
  const itens = n.itens
    .map((i) => [String(i.sku ?? '').replace(/\s+/g, ''), i.quantidade, i.valor_unitario])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2]));
  return JSON.stringify([arred(n.soma_itens ?? 0, 2), itens]);
}

/** Pares de notas com os mesmos itens, quantidades e valores (ex.: Rowex 022.006 x 022.090). */
export function notasDuplicadas(notas) {
  const pares = [];
  for (let i = 0; i < notas.length; i += 1) {
    for (let j = i + 1; j < notas.length; j += 1) {
      if (assinaturaNota(notas[i]) === assinaturaNota(notas[j])) pares.push([notas[i].numero, notas[j].numero]);
    }
  }
  return pares;
}

function casaPadrao(padrao, sku) {
  const p = String(padrao).replace(/\s+/g, '').toUpperCase();
  const s = String(sku).replace(/\s+/g, '').toUpperCase();
  return p.endsWith('*') ? s.startsWith(p.slice(0, -1)) : s === p;
}

/** Variações "Cor:X||Tamanho:Y" de um filho. */
function variacaoDe(e) {
  const partes = [];
  if (e.cor) partes.push(`Cor:${e.cor}`);
  if (e.tamanho) partes.push(`Tamanho:${e.tamanho}`);
  return partes;
}

/**
 * @param {object} p
 * @param {object[]} p.notas notas extraídas, cada uma com `markups`: { vestuario, acessorios } (fator, ex. 2.2; null = não informado)
 * @param {object} [p.shopify] sku (como o Shopify devolveu) → { preco, barcode, titulo }
 * @param {object} [p.existentes] exportação da conta Olist (ver lerExportacaoOlist): { skus, paiDe, paiPorModelo, estoque }
 * @param {object} [p.categoriasForcadas] norm(modelo ou SKU) → 'vestuario' | 'acessorios'
 * @param {object} [p.regrasCategoria] formato de CATEGORIAS_PADRAO
 * @param {object} [p.ajustes] formato de AJUSTES_PADRAO
 * @param {object} [p.decisoes] { ignorarNoCusto: ['NF|SKU'], usarSkuExistente: { skuCerto: skuNaConta } }
 * @param {object} [p.opcoes] { gtin: boolean, tolerancia: number (R$) }
 */
export function montarLote({
  notas,
  shopify = {},
  existentes = null,
  categoriasForcadas = {},
  regrasCategoria,
  ajustes = AJUSTES_PADRAO,
  decisoes = {},
  opcoes = {},
}) {
  const tolerancia = opcoes.tolerancia ?? 1.0;
  const temShopify = Object.keys(shopify ?? {}).length > 0;
  const prefixos = ajustes.prefixosComEspaco ?? PREFIXOS_COM_ESPACO;
  const descricoesAjuste = ajustes.descricoes ?? {};
  const precosManuais = ajustes.precosManuais ?? [];
  const ignorarNoCusto = new Set(decisoes.ignorarNoCusto ?? []);
  const usarSkuExistente = decisoes.usarSkuExistente ?? {};

  const paiExistente = existentes?.paiDe ?? {};
  const skusExistentes = new Set(existentes?.skus ?? []);
  const paiPorModelo = existentes?.paiPorModelo ?? {};
  const estoqueExistente = existentes?.estoque ?? {};
  const existentesSemEspaco = new Map();
  for (const s of skusExistentes) {
    const k = s.replace(/ /g, '');
    if (!existentesSemEspaco.has(k)) existentesSemEspaco.set(k, []);
    existentesSemEspaco.get(k).push(s);
  }

  const regras = carregarCategorias(regrasCategoria);
  const forcar = {};
  for (const [alvo, c] of Object.entries(categoriasForcadas ?? {})) forcar[norm(alvo)] = c;

  const revisar = []; // { alvo, motivo, tipo }
  const corrigidos = []; // { bruto, final, nota }
  const erros = []; // impedem a geração
  const divergencias = []; // preço x markup
  const brindes = [];
  const precosSemShopify = [];
  const liquidacao = [];
  const ncmDivergente = [];
  const rev = (alvo, motivo, tipo) => revisar.push({ alvo, motivo, tipo });

  // ---- notas duplicadas
  const duplicadas = notasDuplicadas(notas);

  // ---- consolida itens por SKU
  const itens = new Map();
  for (const n of notas) {
    const somaDescItens = n.itens.reduce((s, i) => s + (i.v_desc || 0), 0);
    const somaItens = n.itens.reduce((s, i) => s + (i.valor_total || 0), 0);
    // [MELHORIA] desconto só no total da nota: rateado pelo valor dos itens.
    const rateio = !somaDescItens && n.v_desc_total > 0 && somaItens > 0 ? n.v_desc_total / somaItens : 0;
    for (const it of n.itens) {
      let [sku, achou] = resolverSku(it, shopify, prefixos);
      const bruto = it.sku_bruto || it.sku;
      if (it.continuacao_sku || bruto.replace(/ /g, '') !== sku.replace(/ /g, '') || (bruto !== sku && bruto.includes(' '))) {
        corrigidos.push({ bruto: bruto + (it.continuacao_sku ? ` + ${it.continuacao_sku}` : ''), final: sku, nota: n.numero });
      }
      // [MELHORIA] descrição corrigida por SKU antes de tudo
      const descAjuste = descricoesAjuste[sku.replace(/\s+/g, '')] ?? descricoesAjuste[sku];
      const { limpa, modelo, cor, tamanho } = limparDescricao(descAjuste ?? it.descricao);
      let cat;
      let motivoCat;
      if (forcar[norm(sku)] || forcar[norm(modelo)]) {
        cat = forcar[norm(sku)] || forcar[norm(modelo)];
        motivoCat = 'forçada';
      } else {
        [cat, motivoCat] = classificar(modelo, it.ncm, regras);
      }
      const m = n.markups?.[cat] ?? null;
      if (!(m > 0)) {
        erros.push(
          `NF ${n.numero}: o item ${sku} (${modelo}) é de ${NOME_CAT[cat]}, mas não foi confirmado markup para essa categoria nesta nota.`
        );
      }
      let e = itens.get(sku);
      if (!e) {
        e = {
          sku,
          descricao: limpa,
          modelo,
          cor,
          tamanho,
          ncm: it.ncm,
          origem: it.origem,
          unidade: 'Un',
          qtd: 0,
          custoTotal: 0,
          notas: [],
          noShopify: achou,
          precosCalc: [],
          ocorrencias: [],
          categoria: cat,
          catMotivo: motivoCat,
          gtinNota: it.gtin || '',
        };
        itens.set(sku, e);
      }
      const q = it.quantidade || 0;
      const vun = it.valor_unitario || 0;
      const desc = it.v_desc || (rateio ? (it.valor_total || 0) * rateio : 0);
      // [MELHORIA] custo líquido: (vProd − vDesc) ÷ qCom; sem desconto, o valor unitário da nota.
      const vunLiq = desc > 0 && q ? ((it.valor_total || 0) - desc) / q : vun;
      e.qtd += q;
      e.notas.push(n.numero);
      e.ocorrencias.push({ nota: n.numero, q, vun, vunLiq, desc });
      e.precosCalc.push({ nota: n.numero, vun, markup: m, calc: m > 0 ? vun * m : null });
      if (e.ncm !== it.ncm) {
        rev(sku, `NCM diferente entre notas (${e.ncm} x ${it.ncm})`, 'ncm');
        ncmDivergente.push({ alvo: sku, ncms: [fmtNcm(e.ncm), fmtNcm(it.ncm)], onde: 'entre notas' });
      }
    }
  }

  // ---- custo de cada SKU (média ponderada), com brindes fora quando decidido
  for (const e of itens.values()) {
    const maior = Math.max(...e.ocorrencias.map((o) => o.vun));
    for (const o of e.ocorrencias) {
      if (e.ocorrencias.length > 1 && o.vun < maior * FRACAO_BRINDE) {
        const chave = `${o.nota}|${e.sku}`;
        brindes.push({ chave, sku: e.sku, nota: o.nota, vun: o.vun, maior, ignorado: ignorarNoCusto.has(chave) });
        rev(
          e.sku,
          `valor unitário ${brl(o.vun)} na NF ${o.nota}, bem abaixo de ${brl(maior)} em outra nota (brinde?)` +
            (ignorarNoCusto.has(chave) ? ': fora do custo médio' : ': distorce o custo médio'),
          'brinde'
        );
      }
    }
    const conta = e.ocorrencias.filter((o) => !ignorarNoCusto.has(`${o.nota}|${e.sku}`));
    const base = conta.length ? conta : e.ocorrencias;
    const qBase = base.reduce((s, o) => s + o.q, 0);
    e.custoTotal = base.reduce((s, o) => s + o.q * o.vunLiq, 0);
    e.custo = qBase ? arred(e.custoTotal / qBase, 2) : 0;
  }

  // ---- preço de cada SKU
  const semPreco = [];
  for (const e of itens.values()) {
    const sh = Object.hasOwn(shopify ?? {}, e.sku) ? shopify[e.sku] : null;
    e.barcode = sh?.barcode ?? '';
    e.tituloShopify = sh?.titulo ?? '';
    if (sh && sh.preco) {
      e.preco = sh.preco;
      e.origemPreco = 'Shopify';
      for (const { nota, vun, markup, calc } of e.precosCalc) {
        if (calc === null) continue;
        if (Math.abs(calc - e.preco) > Math.max(tolerancia, 0.01 * e.preco)) {
          const d = {
            sku: e.sku,
            descricao: e.descricao,
            nota,
            custo: vun,
            markup,
            calculado: calc,
            preco: e.preco,
            markupReal: vun ? e.preco / vun : null,
            descontoReal: (1 - vun / e.preco) * 100,
          };
          divergencias.push(d);
          rev(
            e.sku,
            `preço não bate na NF ${nota}: custo ${brl(vun)} × markup ${brl(markup, 4)} = ${brl(calc)}, ` +
              `Shopify ${brl(e.preco)} (markup real ${d.markupReal ? brl(d.markupReal, 4) : '—'}, desconto real ${brl(d.descontoReal)}%)`,
            'preco'
          );
        }
      }
    } else {
      semPreco.push(e);
    }
  }
  // [MELHORIA] fora do Shopify ou com preço 0: mesmo modelo e mesmo custo → preço manual → custo × markup
  for (const e of semPreco) {
    const sh = shopify?.[e.sku];
    const irmao = [...itens.values()].find(
      (x) => x !== e && x.origemPreco === 'Shopify' && chaveModelo(x.modelo) === chaveModelo(e.modelo) && x.custo === e.custo
    );
    const manual = precosManuais.find((p) => casaPadrao(p.padrao, e.sku));
    const ultimo = e.precosCalc[e.precosCalc.length - 1];
    if (irmao) {
      e.preco = irmao.preco;
      e.origemPreco = `mesmo modelo e custo (${irmao.sku})`;
    } else if (manual) {
      e.preco = manual.preco;
      e.origemPreco = `preço manual (${manual.padrao})`;
    } else {
      e.preco = ultimo?.calc ? arred(ultimo.calc, 2) : 0;
      e.origemPreco = 'calculado pelo markup';
    }
    const motivo = sh ? 'preço R$ 0,00 no Shopify' : temShopify ? 'SKU não encontrado no Shopify' : 'sem consulta ao Shopify';
    precosSemShopify.push({ sku: e.sku, descricao: e.descricao, motivo, preco: e.preco, origem: e.origemPreco });
    rev(e.sku, `${motivo}: preço ${brl(e.preco)} (${e.origemPreco})`, 'sem_shopify');
  }
  // [MELHORIA] liquidação
  for (const e of itens.values()) {
    if (e.preco && e.custo && e.preco <= e.custo * FATOR_LIQUIDACAO) {
      liquidacao.push({ sku: e.sku, descricao: e.descricao, preco: e.preco, custo: e.custo });
      rev(e.sku, `preço de venda ${brl(e.preco)} quase igual ao custo ${brl(e.custo)}: produto em liquidação no Shopify?`, 'liquidacao');
    }
  }

  // ---- SKU que já existe na conta com outra formatação de espaço (armadilha 2)
  // [MELHORIA] a pessoa pode escolher usar o SKU da conta.
  for (const [certo, daConta] of Object.entries(usarSkuExistente)) {
    const e = itens.get(certo);
    if (!e || !daConta || itens.has(daConta)) continue;
    itens.delete(certo);
    corrigidos.push({ bruto: certo, final: daConta, nota: 'conta Olist' });
    e.skuShopify = certo;
    e.sku = daConta;
    itens.set(daConta, e);
  }
  const conflitos = [];
  for (const sku of [...itens.keys()]) {
    if (skusExistentes.has(sku)) continue;
    const olds = (existentesSemEspaco.get(sku.replace(/ /g, '')) ?? []).filter((s) => s !== sku);
    if (olds.length) {
      const e = itens.get(sku);
      itens.delete(sku);
      conflitos.push({
        sku,
        naConta: olds,
        descricao: e.descricao,
        categoria: e.categoria,
        qtd: e.qtd,
        custo: e.custo,
        preco: e.preco,
        estoqueConta: olds.map((o) => estoqueExistente[o]).find((v) => v !== undefined) ?? null,
      });
    }
  }

  // ---- agrupa por modelo
  const grupos = new Map();
  const nomes = new Map();
  for (const e of itens.values()) {
    const k = chaveModelo(e.modelo);
    if (!grupos.has(k)) {
      grupos.set(k, []);
      nomes.set(k, new Map());
    }
    grupos.get(k).push(e);
    contar(nomes.get(k), e.modelo);
  }
  const nomeDe = (k) => maisComum(nomes.get(k));

  const catGrupo = {};
  const categoriaRevisar = [];
  for (const [k, g] of grupos) {
    const nome = nomeDe(k);
    let c;
    let mot;
    if (forcar[norm(nome)]) {
      c = forcar[norm(nome)];
      mot = 'forçada';
    } else {
      const cont = new Map();
      for (const x of g) contar(cont, x.categoria);
      c = maisComum(cont);
      const motivos = new Map();
      for (const x of g) if (x.categoria === c) contar(motivos, x.catMotivo);
      mot = maisComum(motivos);
      if (cont.size > 1) {
        rev(
          nome,
          `variações em categorias diferentes (${[...cont].map(([a, b]) => `${a}: ${b}`).join(', ')}); o modelo inteiro foi para ${NOME_CAT[c]}`,
          'categoria'
        );
      }
    }
    catGrupo[k] = { categoria: c, motivo: mot };
    if (mot === 'NCM' || mot === 'indefinido') {
      categoriaRevisar.push({ modelo: nome, categoria: c, motivo: mot, ncm: g[0].ncm });
      rev(
        nome,
        `categoria ${NOME_CAT[c]} definida pelo ${mot === 'NCM' ? 'NCM' : 'padrão (nome e NCM não reconhecidos)'}: confirme na etapa de categorias`,
        'categoria'
      );
    }
  }

  const todosSkus = new Set();
  for (const g of grupos.values()) for (const x of g) todosSkus.add(x.sku);

  const prefixo = (g) => {
    if (g.length === 1) {
      const s = g[0].sku;
      return g[0].tamanho ? s.replace(RE_TAM_SKU, '') : s;
    }
    return lcp(g.map((x) => x.sku));
  };
  const ehSimples = (k, g) =>
    g.length === 1 && !g[0].tamanho && !Object.hasOwn(paiPorModelo, k) && !Object.hasOwn(paiExistente, g[0].sku);

  const cand = new Map();
  for (const [k, g] of grupos) {
    if (ehSimples(k, g)) continue;
    cand.set(k, prefixo(g).replace(/[-_ /]+$/, ''));
  }
  const contagem = new Map();
  for (const p of cand.values()) contar(contagem, p);
  const paisUsados = new Set();

  function skuPai(k, g) {
    // 1) pai que já existe na conta da franquia
    const ps = new Map();
    for (const x of g) if (Object.hasOwn(paiExistente, x.sku)) contar(ps, paiExistente[x.sku]);
    if (ps.size) return [maisComum(ps), 'existente'];
    if (Object.hasOwn(paiPorModelo, k)) return [paiPorModelo[k], 'existente (pelo nome)'];
    const nome = nomeDe(k);
    let p = cand.get(k);
    const primeira = slugSku(nome).split('-')[0];
    if (p.length >= 5 && !todosSkus.has(p)) {
      if ((contagem.get(p) ?? 0) > 1) {
        // 2) mesmo prefixo em mais de um modelo → prefixo + primeira palavra do nome
        const q = `${p}-${primeira}`;
        if (!paisUsados.has(q)) return [q, 'prefixo+nome'];
      } else if (
        // 3) prefixo que contém o de outro modelo (ex.: G-S928225 x G-S9282) → nome
        ![...cand].some(([kk, pp]) => kk !== k && pp.length >= 5 && p !== pp && p.startsWith(pp)) &&
        !paisUsados.has(p)
      ) {
        return [p, 'prefixo'];
      }
    }
    // 4) nome do produto em maiúsculas
    p = slugSku(nome);
    const base = p;
    let n = 2;
    while (paisUsados.has(p) || todosSkus.has(p)) {
      p = `${base}-${n}`;
      n += 1;
    }
    return [p, 'nome'];
  }

  const linhas = [];
  const linha = ({ sku, desc, ncm, origem, preco, custo, tipo, estoque = null, pai = '', variacao = '', gtin = '', cat }) => {
    const r = { ...COLS_FIXAS, _cat: cat };
    Object.assign(r, {
      'Código (SKU)': sku,
      Descrição: desc,
      'NCM (Classificação fiscal)': fmtNcm(ncm),
      Origem: origem,
      Preço: arred(preco, 2),
      'Preço de custo': arred(custo, 2),
      'Tipo do produto': tipo,
    });
    if (estoque !== null) r.Estoque = estoque;
    if (pai) r['Código do pai'] = pai;
    if (variacao) r['Variações'] = variacao;
    if (gtin && opcoes.gtin) {
      r['GTIN/EAN'] = gtin;
      r['GTIN/EAN tributável'] = gtin;
    }
    linhas.push(r);
  };

  const resumoGrupos = [];
  const variacoesIguais = [];
  for (const [k, g] of grupos) {
    const nome = nomeDe(k);
    const cat = catGrupo[k].categoria;
    if (nomes.get(k).size > 1) rev(nome, `nomes diferentes juntados num pai só: ${[...nomes.get(k).keys()].join(' / ')}`, 'grupo');
    if (ehSimples(k, g)) {
      const e = g[0];
      linha({ sku: e.sku, desc: e.descricao, ncm: e.ncm, origem: e.origem, preco: e.preco, custo: e.custo, tipo: 'S', estoque: e.qtd, gtin: e.barcode, cat });
      resumoGrupos.push({ nome, pai: '(simples)', origemPai: 'simples', variacoes: 1, pecas: e.qtd, categoria: cat, motivoCategoria: catGrupo[k].motivo });
      continue;
    }
    const [psku, origemPai] = skuPai(k, g);
    paisUsados.add(psku);
    const ncmPai = moda(g.map((x) => x.ncm));
    const ncms = [...new Set(g.map((x) => x.ncm))];
    if (ncms.length > 1) {
      const lista = ncms.map(fmtNcm).sort();
      rev(psku, `NCM diferente entre as cores: ${lista.join(', ')} (pai ficou com ${fmtNcm(ncmPai)})`, 'ncm');
      ncmDivergente.push({ alvo: `${psku} (${nome})`, ncms: lista, onde: 'entre as cores' });
    }
    const tq = g.reduce((s, x) => s + x.qtd, 0);
    const custoPai = tq ? arred(g.reduce((s, x) => s + x.custo * x.qtd, 0) / tq, 2) : 0;
    linha({ sku: psku, desc: nome, ncm: ncmPai, origem: moda(g.map((x) => x.origem)), preco: moda(g.map((x) => x.preco)), custo: custoPai, tipo: 'V', cat });
    const porVariacao = new Map();
    for (const e of g) {
      let partes = variacaoDe(e);
      if (!partes.length) {
        rev(e.sku, 'não consegui separar cor/tamanho da descrição', 'descricao');
        partes = [`Cor:${e.descricao}`];
      }
      const variacao = partes.join('||');
      if (!porVariacao.has(variacao)) porVariacao.set(variacao, []);
      porVariacao.get(variacao).push(e.sku);
      linha({ sku: e.sku, desc: e.descricao, ncm: e.ncm, origem: e.origem, preco: e.preco, custo: e.custo, tipo: 'S', estoque: e.qtd, pai: psku, variacao, gtin: e.barcode, cat });
    }
    // [MELHORIA] a Olist recusa duas variações iguais no mesmo pai (e mostra um erro de cada vez)
    for (const [variacao, skus] of porVariacao) {
      if (skus.length > 1) {
        variacoesIguais.push({
          pai: psku,
          modelo: nome,
          variacao,
          skus,
          titulos: skus.map((s) => itens.get(s)?.tituloShopify || ''),
        });
      }
    }
    resumoGrupos.push({ nome, pai: psku, origemPai, variacoes: g.length, pecas: tq, categoria: cat, motivoCategoria: catGrupo[k].motivo });
  }

  // ---- inventário: a importação de produtos só define o estoque de SKUs novos [MELHORIA]
  const inventario = [];
  const temEstoque = Object.keys(estoqueExistente).length > 0;
  for (const e of itens.values()) {
    if (!skusExistentes.has(e.sku)) continue;
    const atual = Object.hasOwn(estoqueExistente, e.sku) ? estoqueExistente[e.sku] : undefined;
    inventario.push({
      sku: e.sku,
      descricao: e.descricao,
      estoqueConta: atual ?? null,
      quantidade: e.qtd,
      saldo: (atual ?? 0) + e.qtd,
      categoria: catGrupo[chaveModelo(e.modelo)]?.categoria ?? e.categoria,
    });
  }

  // ---- por categoria e por nota
  const porCategoria = {};
  for (const cat of CATS) {
    const sub = linhas.filter((r) => r._cat === cat);
    if (!sub.length) continue;
    const filhos = sub.filter((r) => r['Tipo do produto'] === 'S');
    porCategoria[cat] = {
      linhas: sub,
      pais: sub.length - filhos.length,
      filhos: filhos.length,
      pecas: sub.reduce((s, r) => s + (r.Estoque || 0), 0),
      custo: filhos.reduce((s, r) => s + (r.Estoque || 0) * r['Preço de custo'], 0),
    };
  }
  const resumoNotas = notas.map((n) => {
    const tot = n.valor_total_produtos;
    return {
      numero: n.numero,
      fonte: n.fonte,
      destinatario: n.destinatario?.nome || n.destinatario?.cnpj || '',
      markups: n.markups ?? {},
      itens: n.itens.length,
      pecas: n.itens.reduce((s, i) => s + (i.quantidade || 0), 0),
      soma: n.soma_itens,
      total: tot,
      confere: tot === null || tot === undefined ? null : Math.abs(n.soma_itens - tot) <= 0.05,
      avisos: n.avisos ?? [],
    };
  });

  const bloqueios = [...erros];
  for (const v of variacoesIguais) {
    bloqueios.push(`O pai ${v.pai} (${v.modelo}) ficaria com duas variações iguais "${v.variacao}": ${v.skus.join(', ')}.`);
  }

  return {
    linhas,
    porCategoria,
    resumoNotas,
    resumoGrupos,
    catGrupo,
    revisar,
    corrigidos: corrigidos.filter((c) => c.bruto !== c.final),
    conflitos,
    duplicadas,
    divergencias,
    brindes,
    precosSemShopify,
    liquidacao,
    ncmDivergente,
    categoriaRevisar,
    variacoesIguais,
    inventario,
    inventarioSemEstoque: inventario.length > 0 && !temEstoque,
    bloqueios,
    pecas: linhas.reduce((s, r) => s + (r.Estoque || 0), 0),
  };
}

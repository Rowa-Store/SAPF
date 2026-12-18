// extrairNfePdf.js — lê os itens de uma DANFE (PDF) de venda para franquia.
//
// Porte fiel do ramo PDF de docs/referencia-danfe-olist/scripts/extrair_nfe.py
// (`extrair_pdf` + o pós-processamento do `main`): mesmas regex, mesma ordem de
// decisão e mesmas tolerâncias. O Python usa o pdfplumber; aqui o texto vem do
// pdfjs-dist e é convertido para o mesmo formato de palavras do pdfplumber
// (`{ text, x0, top }`, com `top` medido a partir do topo da página).
//
// A lógica fica em funções puras (`extrairDePalavras` e auxiliares), testáveis
// sem PDF; só `extrairNfePdf` depende do pdfjs. O XML é sempre preferível: o
// PDF quebra códigos longos em duas linhas, e o texto que continua na coluna
// CÓDIGO vai para `continuacao_sku` — quem decide se ele faz parte do SKU é
// quem monta a planilha, conferindo com os SKUs do Shopify.

export const RE_NCM = /^\d{8}$/;
export const RE_CST = /^\d{3,4}$/;
export const RE_CFOP = /^\d{4}$|^\d\.\d{3}$/;
export const RE_NUM = /^-?[\d.]*\d,\d+$|^-?\d+$/;
export const FIM_TABELA = [
  'DADOS ADICIONAIS',
  'INFORMAÇÕES COMPLEMENTARES',
  'INFORMACOES COMPLEMENTARES',
  'CÁLCULO DO ISSQN',
  'CALCULO DO ISSQN',
  'RESERVADO AO FISCO',
];

// Tolerâncias do agrupamento de caracteres em palavras do pdfplumber
// (x_tolerance e y_tolerance padrão).
const X_TOL = 3;
const Y_TOL = 3;
const DESCENDENTE = 0.212;

// '1.234,56' → 1234.56 ; '5,0000' → 5 ; vazio ou inválido → null.
export function brNum(s) {
  let t = String(s ?? '').trim().replace(/ /g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(/,/g, '.');
  // float() do Python: aceita só número decimal completo.
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return null;
  return Number(t);
}

// '22181' → '022.181'
export function fmtNf(n) {
  let d = String(n ?? '').replace(/\D/g, '');
  if (!d) return '';
  d = d.padStart(6, '0').slice(-9);
  return d.length > 3 ? `${d.slice(0, -3)}.${d.slice(-3)}` : d;
}

// Arredonda como o round() do Python para 2 casas (suficiente para valores
// monetários vindos da nota).
function arredondar2(v) {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

// Agrupa palavras por linha (coordenada top), como `_linhas` do Python: ordena
// por (round(top), x0) e junta enquanto o top estiver a até `tol` do top da
// primeira palavra da linha.
export function agruparLinhas(words, tol = 2.5) {
  const ordenadas = [...words].sort((a, b) => {
    const ra = pyRound(a.top);
    const rb = pyRound(b.top);
    return ra !== rb ? ra - rb : a.x0 - b.x0;
  });
  const linhas = [];
  for (const w of ordenadas) {
    const ultima = linhas[linhas.length - 1];
    if (ultima && Math.abs(ultima.top - w.top) <= tol) ultima.words.push(w);
    else linhas.push({ top: w.top, words: [w] });
  }
  for (const l of linhas) {
    l.words.sort((a, b) => a.x0 - b.x0);
    l.texto = l.words.map((w) => w.text).join(' ');
  }
  return linhas;
}

// round() do Python arredonda .5 para o par.
function pyRound(v) {
  const f = Math.floor(v);
  const diff = v - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// Acha a linha do cabeçalho da tabela de produtos e devolve os limites das
// colunas: `{ indice, xs: { cod, desc, ncm } }`, ou `{ indice: null, xs: null }`.
export function acharCabecalho(linhas) {
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    const up = l.texto.toUpperCase();
    if (up.includes('NCM') && up.includes('DESCRI') && (up.includes('CÓD') || up.includes('COD'))) {
      const xs = {};
      for (const w of l.words) {
        const u = w.text.toUpperCase();
        if (u.startsWith('CÓD') || u.startsWith('COD')) {
          if (!('cod' in xs)) xs.cod = w.x0;
        } else if (u.startsWith('DESCRI')) {
          if (!('desc' in xs)) xs.desc = w.x0;
        } else if (u.startsWith('NCM')) {
          if (!('ncm' in xs)) xs.ncm = w.x0;
        }
      }
      if ('cod' in xs && 'desc' in xs && 'ncm' in xs) return { indice: i, xs };
    }
  }
  return { indice: null, xs: null };
}

// Procura 'VALOR TOTAL DOS PRODUTOS' na 1ª página e o número logo abaixo dele.
export function totalProdutos(palavrasPagina1) {
  const linhas = agruparLinhas(palavrasPagina1);
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    const up = l.texto.toUpperCase();
    if (up.includes('TOTAL DOS PRODUTOS') || up.includes('TOTAL PRODUTOS')) {
      const lab = l.words.filter((w) => ['PRODUTOS', 'PRODUTOS:'].includes(w.text.toUpperCase()));
      const x0 = lab.length ? lab[0].x0 : l.words[0].x0;
      for (const nxt of linhas.slice(i + 1, i + 4)) {
        const cand = nxt.words.filter(
          (w) => RE_NUM.test(w.text) && w.text.includes(',') && w.x0 >= x0 - 80 && w.x0 <= x0 + 120,
        );
        if (cand.length) return brNum(cand[0].text);
      }
    }
  }
  return null;
}

const juntar = (ws, sep) => ws.map((w) => w.text).join(sep);

// Toda a lógica de `extrair_pdf` + pós-processamento do `main`, sobre páginas
// já convertidas: `[{ texto, palavras: [{ text, x0, top }] }]` (só o `texto`
// da 1ª página é usado, para número e CNPJs).
export function extrairDePalavras(paginas, nomeArquivo = '') {
  const out = {
    arquivo: String(nomeArquivo ?? ''),
    fonte: 'pdf',
    numero: '',
    serie: '',
    emissao: '',
    chave: '',
    emitente: { cnpj: '', nome: '' },
    destinatario: { cnpj: '', nome: '' },
    valor_total_produtos: null,
    itens: [],
    avisos: [],
  };
  const texto1 = paginas[0]?.texto || '';
  const m = texto1.match(/N[º°o.]?\s*:?\s*(\d{3}\.\d{3}\.\d{3}|\d{3}\.\d{3}|\d{6,9})/);
  if (m) out.numero = fmtNf(m[1]);
  // série: o Python deixa vazio; aqui vem do quadro do número ("SÉRIE 1")
  const ms = texto1.match(/S[ÉE]RIE\s*:?\s*(\d{1,3})\b/i);
  if (ms) out.serie = ms[1];
  const cnpjs = texto1.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g) || [];
  if (cnpjs.length) {
    out.emitente.cnpj = cnpjs[0];
    if (cnpjs.length > 1) out.destinatario.cnpj = cnpjs[1];
  }
  out.valor_total_produtos = paginas.length ? totalProdutos(paginas[0].palavras) : null;

  let atual = null;
  paginas.forEach((pagina, pno) => {
    const linhas = agruparLinhas(pagina.palavras);
    const { indice: hi, xs } = acharCabecalho(linhas);
    if (hi === null) return;
    for (const l of linhas.slice(hi + 1)) {
      const up = l.texto.toUpperCase();
      if (FIM_TABELA.some((f) => up.includes(f))) break;
      const ws = l.words;
      // item = linha com token de NCM (8 dígitos) na região da coluna NCM
      const ncmIdx = ws.findIndex((w) => RE_NCM.test(w.text) && w.x0 >= xs.ncm - 15);
      const codW = ws.filter((w) => w.x0 < xs.desc - 1);
      const descW = ws.filter((w) => xs.desc - 1 <= w.x0 && w.x0 < xs.ncm - 15);
      if (ncmIdx !== -1) {
        // NCM CST CFOP UN QTD VUNIT VTOTAL ...
        const resto = ws.slice(ncmIdx + 1).map((w) => w.text);
        if (resto.length < 6) {
          out.avisos.push(`pág ${pno + 1}: linha de item incompleta: ${l.texto}`);
          continue;
        }
        const [cst, cfop, un] = resto;
        atual = {
          sku: juntar(codW, ''), // sem espaços entre pedaços
          sku_bruto: juntar(codW, ' '),
          descricao: juntar(descW, ' '),
          ncm: ws[ncmIdx].text,
          cst,
          origem: /^\d/.test(cst) ? Number(cst[0]) : null,
          cfop: cfop.replace(/\./g, ''),
          unidade: un,
          quantidade: brNum(resto[3]),
          valor_unitario: brNum(resto[4]),
          valor_total: brNum(resto[5]),
          v_desc: 0,
          gtin: '',
          continuacao_sku: '',
          pagina: pno + 1,
        };
        out.itens.push(atual);
      } else if (atual !== null) {
        // linha de continuação: código e/ou descrição quebrados
        if (codW.length) atual.continuacao_sku += juntar(codW, '');
        if (descW.length) atual.descricao += ' ' + juntar(descW, ' ');
      }
    }
    atual = null; // item não continua na página seguinte com segurança
  });
  if (!out.itens.length) out.avisos.push('Nenhum item encontrado no PDF. Peça o XML da nota.');

  // pós-processamento do main()
  for (const it of out.itens) it.descricao = it.descricao.replace(/\s+/g, ' ').trim();
  out.soma_itens = arredondar2(out.itens.reduce((s, i) => s + (i.valor_total || 0), 0));
  if (out.valor_total_produtos === null) {
    out.avisos.push("Não achei o 'valor total dos produtos' na nota: confira a soma manualmente.");
  } else if (Math.abs(out.soma_itens - out.valor_total_produtos) > 0.05) {
    out.avisos.push(
      `Soma dos itens (${out.soma_itens.toFixed(2)}) diferente do total dos produtos ` +
        `(${out.valor_total_produtos.toFixed(2)}). Algum item pode não ter sido lido.`,
    );
  }
  return out;
}

// ------------------------------------------------------------ pdfjs ----

// Larguras dos caracteres da Helvetica (AFM, em milésimos do corpo), de ' ' a
// '~'. O pdfjs dá só a largura do item inteiro; a posição de cada palavra
// dentro dele é estimada pela soma das larguras dos caracteres anteriores, o
// que fica bem mais perto do pdfplumber (que tem a posição de cada caractere)
// do que dividir a largura igualmente entre os caracteres.
const LARGURAS_HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // ' '..'/'
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // '0'..'?'
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // '@'..'O'
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // 'P'..'_'
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // '`'..'o'
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // 'p'..'~'
];
const LARGURAS_EXTRAS = { '·': 278, 'º': 365, 'ª': 370, '°': 400, '§': 556 };

function larguraDoCaractere(c) {
  if (c in LARGURAS_EXTRAS) return LARGURAS_EXTRAS[c];
  let k = c.charCodeAt(0);
  if (k > 126) k = c.normalize('NFD').charCodeAt(0); // letra acentuada → letra base
  return k >= 32 && k <= 126 ? LARGURAS_HELVETICA[k - 32] : 556;
}

// Converte os itens de texto do pdfjs numa lista de palavras no formato do
// pdfplumber. Cada item vira pedaços separados por espaço (x0 estimado pela
// posição do caractere dentro da largura do item); pedaços de itens vizinhos
// que se encostam (distância ≤ 3, mesma linha, sem espaço entre eles) viram
// uma palavra só, como o pdfplumber faz com os caracteres.
export function palavrasDoTexto(items, alturaPagina, origemX = 0, origemY = 0) {
  const pedacos = [];
  let ordem = 0;
  let espacoAntes = true;
  for (const item of items) {
    const str = item.str ?? '';
    if (!str || !str.trim()) {
      if (str) espacoAntes = true;
      continue;
    }
    const t = item.transform;
    const altura = item.height || Math.hypot(t[2], t[3]);
    const x = t[4] - origemX;
    // o pdfplumber mede o topo do caractere pela caixa do pdfminer (linha de
    // base + descendente + corpo); com o descendente da Arial/Helvetica
    // (−0,212 do corpo) o topo fica a 0,788 do corpo acima da linha de base
    const top = alturaPagina - (t[5] - origemY) - altura * (1 - DESCENDENTE);
    const largura = item.width || 0;
    // acumulado[i] = largura relativa dos caracteres antes da posição i
    const acumulado = [0];
    for (let i = 0; i < str.length; i++) acumulado.push(acumulado[i] + larguraDoCaractere(str[i]));
    const total = acumulado[acumulado.length - 1] || 1;
    const n = str.length;
    const re = /\S+/g;
    let mm;
    while ((mm = re.exec(str))) {
      const ini = mm.index;
      const fim = ini + mm[0].length;
      pedacos.push({
        text: mm[0],
        x0: x + (largura * acumulado[ini]) / total,
        x1: x + (largura * acumulado[fim]) / total,
        top,
        ordem: ordem++,
        colavel: ini === 0 && !espacoAntes,
        colaDepois: fim === n,
      });
      espacoAntes = false;
    }
    espacoAntes = /\s$/.test(str);
  }
  // junta pedaços colados: mesma linha (|Δtop| ≤ 3), consecutivos no fluxo e
  // encostados no eixo x
  const palavras = [];
  for (const p of pedacos) {
    const ant = palavras[palavras.length - 1];
    if (
      ant &&
      p.colavel &&
      ant.colaDepois &&
      ant.ordem === p.ordem - 1 &&
      Math.abs(ant.top - p.top) <= Y_TOL &&
      p.x0 - ant.x1 <= X_TOL &&
      p.x0 - ant.x1 >= -X_TOL
    ) {
      ant.text += p.text;
      ant.x1 = p.x1;
      ant.ordem = p.ordem;
      ant.colaDepois = p.colaDepois;
    } else {
      palavras.push({ ...p });
    }
  }
  return palavras.map(({ text, x0, x1, top }) => ({ text, x0, x1, top }));
}

// Texto corrido da página no estilo do `extract_text()` do pdfplumber: linhas
// de cima para baixo, palavras da esquerda para a direita.
export function textoDasPalavras(palavras) {
  return agruparLinhas(palavras, Y_TOL)
    .map((l) => l.texto)
    .join('\n');
}

let pdfjsPromessa = null;

async function carregarPdfjs() {
  if (!pdfjsPromessa) {
    pdfjsPromessa = (async () => {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      // No Node não há Web Worker: registrar o worker no globalThis faz o
      // pdfjs rodar no mesmo processo sem precisar achar o arquivo do worker
      // (que o empacotamento do Next pode mover).
      if (!globalThis.pdfjsWorker) {
        globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
      }
      return pdfjs;
    })();
  }
  return pdfjsPromessa;
}

// Lê a DANFE em PDF (Buffer/Uint8Array) e devolve o mesmo objeto do
// extrair_nfe.py (chaves em snake_case).
export async function extrairNfePdf(dados, nomeArquivo = '') {
  const pdfjs = await carregarPdfjs();
  // cópia: o pdfjs transfere/destaca o buffer recebido
  const data = new Uint8Array(dados.buffer ? dados.buffer.slice(dados.byteOffset, dados.byteOffset + dados.byteLength) : dados);
  const tarefa = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  });
  try {
    const doc = await tarefa.promise;
    const paginas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const [x0, y0, , y1] = page.view;
      const conteudo = await page.getTextContent();
      const palavras = palavrasDoTexto(conteudo.items, y1 - y0, x0, y0);
      paginas.push({ texto: n === 1 ? textoDasPalavras(palavras) : '', palavras });
      page.cleanup();
    }
    return extrairDePalavras(paginas, nomeArquivo);
  } finally {
    await tarefa.destroy();
  }
}

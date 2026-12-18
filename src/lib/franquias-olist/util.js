// util.js — funções pequenas da importação de produtos para franquias
// (DANFE → planilha da Olist). Porte fiel de montar_planilha.py
// (docs/referencia-danfe-olist/scripts): mesmas regras de normalização,
// porque a chave do modelo, o prefixo do pai e a comparação de SKUs dependem
// delas byte a byte.

/** Tira acentos (NFKD sem as marcas combinantes), como `sem_acento` do Python. */
export function semAcento(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]/g, '');
}

/** Minúsculas, sem acento, espaços colapsados. */
export function norm(s) {
  return semAcento(String(s ?? ''))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Só os dígitos. */
export function digitos(s) {
  return String(s ?? '').replace(/\D/g, '');
}

/** '62064000' → '6206.40.00'. Outro tamanho volta como veio. */
export function fmtNcm(n) {
  const d = digitos(n);
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}` : String(n ?? '');
}

/** Maior prefixo comum (compara o menor e o maior da lista, como o Python). */
export function lcp(strs) {
  if (!strs.length) return '';
  let a = strs[0];
  let b = strs[0];
  for (const s of strs) {
    if (s < a) a = s;
    if (s > b) b = s;
  }
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return a.slice(0, i);
}

/** 1234.5 → '1.234,50'. */
export function brl(v, casas = 2) {
  const n = Number(v) || 0;
  const [inteiro, frac] = Math.abs(n).toFixed(casas).split('.');
  const milhar = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 && Number(n.toFixed(casas)) !== 0 ? '-' : ''}${milhar}${frac ? `,${frac}` : ''}`;
}

/** Valor mais frequente (empate: o que apareceu primeiro), ignorando vazios. */
export function moda(vals) {
  const cont = new Map();
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    cont.set(v, (cont.get(v) ?? 0) + 1);
  }
  let melhor = null;
  let max = 0;
  for (const [v, c] of cont) {
    if (c > max) {
      melhor = v;
      max = c;
    }
  }
  return melhor;
}

/** Contador com a ordem de inserção (Counter do Python): mais comum primeiro. */
export function maisComum(contador) {
  let melhor = null;
  let max = -1;
  for (const [v, c] of contador) {
    if (c > max) {
      melhor = v;
      max = c;
    }
  }
  return melhor;
}

export function contar(contador, chave, n = 1) {
  contador.set(chave, (contador.get(chave) ?? 0) + n);
}

/** Arredonda em 2 casas pelo valor binário exato, como o round() do Python
 *  (2.675 → 2.67), para as linhas saírem iguais às do script original. */
export function arred(v, casas = 2) {
  return Number(Number(v).toFixed(casas));
}

/** '12' → 12; '' → null. Número em formato brasileiro ou americano. */
export function lerNumero(texto) {
  if (typeof texto === 'number') return Number.isFinite(texto) ? texto : null;
  let s = String(texto ?? '').trim().replace(/\s|%/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Markup (fator) a partir do desconto: 54,54% → 2,2 (≈ 2,19971). */
export function markupDoDesconto(descontoPct) {
  const d = descontoPct >= 1 ? descontoPct / 100 : descontoPct;
  return d >= 1 || d < 0 ? null : 1 / (1 - d);
}

/** Desconto em % a partir do markup, truncado em 2 casas como no resto do
 *  SAPF (markup.js): 2,2 → 54,54. */
export function descontoDoMarkupPct(markup) {
  return markup > 0 ? Math.floor((1 - 1 / markup) * 10000 + 1e-6) / 100 : null;
}

/**
 * Lê o que a pessoa digitou no campo do markup: aceita o fator ("2,2") ou o
 * desconto ("54,54%" ou "54,54"). Número até 10 é markup; acima, desconto.
 */
export function lerMarkupOuDesconto(texto) {
  const bruto = String(texto ?? '').trim();
  const n = lerNumero(bruto);
  if (n === null || n <= 0) return null;
  if (bruto.includes('%') || n > 10) return markupDoDesconto(n);
  return n >= 1 ? n : null;
}

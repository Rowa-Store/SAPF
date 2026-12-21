// frete.js — conferência do frete cobrado no pedido contra uma estimativa dos
// Correios (cotação feita pelo hub-rowa, POST /api/frete/estimativa). É só
// informação na tela do rascunho: nada aqui bloqueia a nota.

/** Diferença mínima em reais para o frete contar como divergente. Abaixo
 *  disso é ruído de cotação (arredondamento, tabela do dia). */
export const FRETE_DIVERGENCIA_MINIMA_REAIS = 10;

/** Diferença mínima como fração do frete estimado (10%). Vale o maior entre
 *  este e FRETE_DIVERGENCIA_MINIMA_REAIS — em frete caro, R$ 10 é pouco. */
export const FRETE_DIVERGENCIA_MINIMA_FRACAO = 0.1;

/** Serviço padrão da cotação: SEDEX do contrato, o mesmo de TRANSPORTE_PADRAO. */
export const SERVICO_FRETE_PADRAO = '03220';

/**
 * Código do serviço dos Correios a partir da `forma_frete` da nota — o
 * rótulo da Olist traz o código entre parênteses ("SEDEX CONTRATO AG (03220)").
 * Sem código legível, o padrão.
 */
export function servicoDaFormaFrete(formaFrete) {
  return String(formaFrete ?? '').match(/\((\d{5})\)/)?.[1] ?? SERVICO_FRETE_PADRAO;
}

/** Só dígitos do CEP; null quando não tem 8. */
export function cepDeEntrega(endereco) {
  const cep = String(endereco?.zip ?? '').replace(/\D/g, '');
  return cep.length === 8 ? cep : null;
}

/**
 * O botão "! frete divergente" aparece?
 *
 * @param {{ formaEnvio?: string, pesoKg?: string|number|null, cobrado?: number, estimado?: number|null }} dados
 *   `formaEnvio` da nota na tela ('C' = Correios); `cobrado` é o frete do
 *   pedido no Shopify; `estimado` a cotação do Hub (null = não veio).
 * @returns {{ divergente: boolean, diferenca: number|null }}
 *   `diferenca` = estimado − cobrado (positiva: faltou cobrar).
 */
export function freteDivergente({ formaEnvio, pesoKg, cobrado, estimado }) {
  const est = Number(estimado);
  if (estimado == null || !Number.isFinite(est)) return { divergente: false, diferenca: null };
  const cob = Number(cobrado ?? 0) || 0;
  const diferenca = Math.round((est - cob) * 100) / 100;
  if (formaEnvio !== 'C') return { divergente: false, diferenca };
  if (!(Number(pesoKg) > 0)) return { divergente: false, diferenca };
  // Frete zerado com estimativa positiva: sempre aparece.
  if (cob === 0 && est > 0) return { divergente: true, diferenca };
  const limite = Math.max(FRETE_DIVERGENCIA_MINIMA_REAIS, FRETE_DIVERGENCIA_MINIMA_FRACAO * est);
  return { divergente: Math.abs(diferenca) > limite, diferenca };
}

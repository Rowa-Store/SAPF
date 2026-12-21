// hub.js — chamadas do SAPF ao hub-rowa. Só do servidor: o SAPF_HUB_SECRET
// não pode ir para o navegador.
//
//   HUB_URL          endereço do hub-rowa (ex.: https://hub.exemplo.com.br)
//   SAPF_HUB_SECRET  segredo compartilhado; o Hub confere no Bearer

/**
 * Estimativa de frete dos Correios pelo Hub (POST /api/frete/estimativa).
 * Devolve `{ price, serviceCode, serviceName, packageWeightKg, source, warning? }`
 * ou lança erro (Hub fora, sem configuração, resposta inválida).
 */
export async function estimarFreteNoHub({ destinationCep, pesoKg, serviceCode }) {
  const base = (process.env.HUB_URL ?? '').trim().replace(/\/+$/, '');
  const segredo = (process.env.SAPF_HUB_SECRET ?? '').trim();
  if (!base || !segredo) throw new Error('HUB_URL / SAPF_HUB_SECRET não configurados.');

  const res = await fetch(`${base}/api/frete/estimativa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${segredo}` },
    body: JSON.stringify({ destinationCep, pesoKg, ...(serviceCode ? { serviceCode } : {}) }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  const corpo = await res.json().catch(() => null);
  if (!res.ok) throw new Error(corpo?.error ?? `Hub respondeu ${res.status}`);
  if (!corpo || !Number.isFinite(Number(corpo.price))) throw new Error('Resposta do Hub sem preço.');
  return { ...corpo, price: Number(corpo.price) };
}

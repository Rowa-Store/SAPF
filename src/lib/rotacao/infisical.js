// infisical.js — cliente mínimo da API do Infisical para a rotação de
// segredos (scripts/rotacionar-segredos.mjs). Roda no GitHub Actions, não no
// app. Nunca registra valores de segredo em log nem em mensagem de erro.

const URL_PADRAO = 'https://app.infisical.com';

export class ErroInfisical extends Error {}

/** Troca o JWT OIDC do GitHub Actions por um access token da Machine Identity. */
export async function entrarComOidc({ identityId, jwt, baseUrl = URL_PADRAO, fetch = globalThis.fetch }) {
  const res = await fetch(`${baseUrl}/api/v1/auth/oidc-auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identityId, jwt }),
  });
  const corpo = await res.json().catch(() => null);
  if (!res.ok || !corpo?.accessToken) {
    throw new ErroInfisical(`Login OIDC no Infisical falhou (HTTP ${res.status}).`);
  }
  return criarCliente({ token: corpo.accessToken, baseUrl, fetch });
}

/**
 * Cliente de leitura e escrita de segredos.
 * Um "lugar" é { projectId, environment, path }.
 */
export function criarCliente({ token, baseUrl = URL_PADRAO, fetch = globalThis.fetch }) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const url = (nome) => `${baseUrl}/api/v3/secrets/raw/${encodeURIComponent(nome)}`;

  /** Valor do segredo, ou null se ele não existir. */
  async function ler(lugar, nome) {
    const q = new URLSearchParams({
      workspaceId: lugar.projectId,
      environment: lugar.environment,
      secretPath: lugar.path,
    });
    const res = await fetch(`${url(nome)}?${q}`, { headers });
    if (res.status === 404) return null;
    const corpo = await res.json().catch(() => null);
    if (!res.ok) throw new ErroInfisical(`Leitura de ${nome} em ${descrever(lugar)} falhou (HTTP ${res.status}).`);
    const valor = corpo?.secret?.secretValue;
    return valor == null || valor === '' ? null : valor;
  }

  /** Grava o valor: atualiza se o segredo existe, cria se não existe. */
  async function gravar(lugar, nome, valor) {
    const corpo = JSON.stringify({
      workspaceId: lugar.projectId,
      environment: lugar.environment,
      secretPath: lugar.path,
      secretValue: valor,
    });
    let res = await fetch(url(nome), { method: 'PATCH', headers, body: corpo });
    if (res.status === 404) res = await fetch(url(nome), { method: 'POST', headers, body: corpo });
    if (!res.ok) throw new ErroInfisical(`Gravação de ${nome} em ${descrever(lugar)} falhou (HTTP ${res.status}).`);
  }

  return { ler, gravar };
}

export function descrever(lugar) {
  return `${lugar.projectId}/${lugar.environment}${lugar.path}`;
}

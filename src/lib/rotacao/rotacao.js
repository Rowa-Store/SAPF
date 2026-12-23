// rotacao.js — rotação automática dos segredos que o SAPF controla de ponta a
// ponta. Chamado por scripts/rotacionar-segredos.mjs (GitHub Actions).
//
// Fluxo dos segredos: Infisical → Secret Sync → Vercel. A Vercel só aplica um
// valor novo no deploy seguinte, por isso cada rotação termina num Deploy Hook.
// Todas as rotações são "dual-phase": a credencial anterior continua válida
// até a rotação seguinte, para um deploy atrasado não derrubar nada.
//
// Nenhuma função aqui registra valor de segredo; `mascarar` existe para o
// GitHub Actions esconder do log qualquer valor novo que apareça por engano.

import { randomBytes } from 'node:crypto';

export const NOMES = {
  hubSecret: 'SAPF_HUB_SECRET',
  hubSecretAnterior: 'SAPF_HUB_SECRET_ANTERIOR',
  resendKey: 'RESEND_API_KEY',
  resendKeyId: 'RESEND_API_KEY_ID',
  resendKeyIdAnterior: 'RESEND_API_KEY_ID_ANTERIOR',
  resendAdmin: 'RESEND_ADMIN_API_KEY',
  resendDomainId: 'RESEND_DOMAIN_ID',
  sapfDeployHook: 'SAPF_DEPLOY_HOOK',
  hubDeployHook: 'HUB_DEPLOY_HOOK',
};

export class ErroRotacao extends Error {}

export function gerarSegredo() {
  return randomBytes(32).toString('base64url');
}

const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dispara um Deploy Hook da Vercel (POST sem corpo). */
export async function dispararDeploy(url, { fetch = globalThis.fetch, nome = 'deploy' } = {}) {
  if (!url) throw new ErroRotacao(`Deploy Hook de ${nome} não configurado.`);
  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) throw new ErroRotacao(`Deploy Hook de ${nome} respondeu HTTP ${res.status}.`);
}

/**
 * O Hub aceita este segredo? POST /api/frete/estimativa com corpo vazio:
 * 400 (corpo inválido) = autenticou, sem chegar a cotar nos Correios;
 * 401 = segredo recusado.
 */
export async function hubAceita({ hubUrl, segredo, fetch = globalThis.fetch }) {
  const base = hubUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/api/frete/estimativa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${segredo}` },
      body: '{}',
      signal: AbortSignal.timeout(20_000),
    });
    return res.status === 400;
  } catch {
    return false;
  }
}

/**
 * Espera o Hub publicado aceitar o segredo novo. No meio do prazo dispara o
 * Deploy Hook de novo, para o caso de o primeiro deploy ter saído antes de o
 * Secret Sync levar o valor à Vercel.
 */
async function esperarHubAceitar({ hubUrl, segredo, redisparar, fetch, esperar, intervaloMs, tentativas }) {
  for (let i = 1; i <= tentativas; i++) {
    await esperar(intervaloMs);
    if (await hubAceita({ hubUrl, segredo, fetch })) return true;
    if (i === Math.ceil(tentativas / 2)) await redisparar();
  }
  return false;
}

/**
 * Rotação do SAPF_HUB_SECRET (segredo que o SAPF manda ao hub-rowa).
 *
 *   1. Hub: SAPF_HUB_SECRET_ANTERIOR = valor atual do SAPF; SAPF_HUB_SECRET = novo.
 *   2. Deploy do Hub e espera ele aceitar o novo (e ainda aceitar o atual).
 *   3. SAPF: SAPF_HUB_SECRET = novo. O deploy do SAPF fica para o fim do job.
 *
 * Se uma execução anterior parou entre 2 e 3 (Hub com o novo, SAPF ainda com
 * o antigo), retoma do passo 2 com o valor que já está no Hub.
 */
export async function rotacionarHubSecret({
  infisical,
  sapf,
  hub,
  hubUrl,
  hubDeployHook,
  fetch = globalThis.fetch,
  esperar = esperarPadrao,
  gerar = gerarSegredo,
  mascarar = () => {},
  log = () => {},
  esperaSyncMs = 120_000,
  intervaloMs = 20_000,
  tentativas = 45,
}) {
  if (!hubUrl) throw new ErroRotacao('HUB_URL não configurada.');

  const atualSapf = await infisical.ler(sapf, NOMES.hubSecret);
  const atualHub = await infisical.ler(hub, NOMES.hubSecret);
  const anteriorHub = await infisical.ler(hub, NOMES.hubSecretAnterior);
  if (!atualSapf) throw new ErroRotacao(`${NOMES.hubSecret} não existe no projeto do SAPF.`);
  [atualSapf, atualHub, anteriorHub].forEach((v) => v && mascarar(v));

  let novo;
  if (atualHub === atualSapf) {
    novo = gerar();
    mascarar(novo);
    await infisical.gravar(hub, NOMES.hubSecretAnterior, atualSapf);
    await infisical.gravar(hub, NOMES.hubSecret, novo);
    log('Hub: segredo novo gravado; o atual do SAPF ficou como anterior.');
  } else if (atualHub && anteriorHub === atualSapf) {
    novo = atualHub;
    log('Hub já tem um segredo novo de uma execução interrompida: retomando.');
  } else {
    throw new ErroRotacao(
      `${NOMES.hubSecret} difere entre SAPF e Hub, e o anterior do Hub não é o do SAPF. ` +
        'Estado inesperado: alinhe os dois à mão antes de rotacionar.',
    );
  }

  await esperar(esperaSyncMs);
  const deployHub = () => dispararDeploy(hubDeployHook, { fetch, nome: 'hub-rowa' });
  await deployHub();
  log('Hub: deploy disparado; esperando aceitar o segredo novo.');

  const aceitou = await esperarHubAceitar({
    hubUrl, segredo: novo, redisparar: deployHub, fetch, esperar, intervaloMs, tentativas,
  });
  if (!aceitou) {
    throw new ErroRotacao(
      'O Hub publicado não aceitou o segredo novo no prazo. O SAPF não foi alterado e segue ' +
        'funcionando com o atual; a próxima execução retoma daqui.',
    );
  }
  if (!(await hubAceita({ hubUrl, segredo: atualSapf, fetch }))) {
    throw new ErroRotacao(
      'O Hub aceita o segredo novo mas recusa o atual do SAPF: confira SAPF_HUB_SECRET_ANTERIOR no Hub ' +
        'e o frete divergente no SAPF. O SAPF não foi alterado.',
    );
  }

  await infisical.gravar(sapf, NOMES.hubSecret, novo);
  log('SAPF: segredo novo gravado (o Hub aceita o novo e o anterior).');
  return { deploySapf: true };
}

/**
 * Rotação da RESEND_API_KEY (e-mail da nota).
 *
 *   1. Cria uma chave nova (sending access) com a chave administrativa.
 *   2. SAPF: RESEND_API_KEY = nova. IDs: anterior ← atual ← nova.
 *   3. Apaga a chave de duas rotações atrás (substituída há um ciclo inteiro).
 *
 * Na primeira execução, sem RESEND_API_KEY_ID, nada é apagado: a chave criada
 * à mão continua valendo até alguém apagá-la no painel do Resend (ou até seu
 * ID ser gravado em RESEND_API_KEY_ID antes da primeira rotação).
 */
export async function rotacionarResend({
  infisical,
  sapf,
  controle,
  fetch = globalThis.fetch,
  mascarar = () => {},
  log = () => {},
  hoje = new Date(),
}) {
  const admin = await infisical.ler(controle, NOMES.resendAdmin);
  if (!admin) throw new ErroRotacao(`${NOMES.resendAdmin} não existe em ${controle.path}.`);
  mascarar(admin);
  const domainId = await infisical.ler(controle, NOMES.resendDomainId);
  const idAtual = await infisical.ler(controle, NOMES.resendKeyId);
  const idAnterior = await infisical.ler(controle, NOMES.resendKeyIdAnterior);

  const cabecalhos = { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };
  const res = await fetch('https://api.resend.com/api-keys', {
    method: 'POST',
    headers: cabecalhos,
    body: JSON.stringify({
      name: `sapf-${hoje.toISOString().slice(0, 10)}`,
      permission: 'sending_access',
      ...(domainId ? { domain_id: domainId } : {}),
    }),
  });
  const corpo = await res.json().catch(() => null);
  if (!res.ok || !corpo?.token || !corpo?.id) {
    throw new ErroRotacao(`Resend não criou a chave nova (HTTP ${res.status}). Nada foi alterado.`);
  }
  mascarar(corpo.token);

  await infisical.gravar(sapf, NOMES.resendKey, corpo.token);
  if (idAtual) await infisical.gravar(controle, NOMES.resendKeyIdAnterior, idAtual);
  await infisical.gravar(controle, NOMES.resendKeyId, corpo.id);
  log(`Resend: chave nova ${corpo.id} gravada.`);

  return {
    deploySapf: true,
    // Só depois do deploy do SAPF: apaga a chave de duas rotações atrás.
    depoisDoDeploy: idAnterior
      ? async () => {
          const del = await fetch(`https://api.resend.com/api-keys/${encodeURIComponent(idAnterior)}`, {
            method: 'DELETE',
            headers: cabecalhos,
          });
          if (!del.ok && del.status !== 404) {
            throw new ErroRotacao(`Resend não apagou a chave antiga ${idAnterior} (HTTP ${del.status}).`);
          }
          log(`Resend: chave antiga ${idAnterior} apagada.`);
        }
      : null,
  };
}

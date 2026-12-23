// rotacionar-segredos.mjs — roda no GitHub Actions (.github/workflows/rotacao-segredos.yml).
//
//   node scripts/rotacionar-segredos.mjs rotacionar [hub|resend|todos]
//   node scripts/rotacionar-segredos.mjs redeploy
//
// "redeploy" só dispara os Deploy Hooks do SAPF e do Hub: garante que um
// segredo rotacionado chegue à produção mesmo sem push no main.
//
// Variáveis (Actions → Variables): INFISICAL_IDENTITY_ID, INFISICAL_SAPF_PROJECT_ID,
// INFISICAL_HUB_PROJECT_ID, HUB_URL e, opcionais, INFISICAL_URL,
// INFISICAL_OIDC_AUDIENCE, INFISICAL_ENV (prod), INFISICAL_HUB_PATH (/).
// Os segredos de controle (Deploy Hooks, chave administrativa do Resend) ficam
// no Infisical, projeto do SAPF, pasta /rotacao, que o Secret Sync não envia
// para a Vercel. Ver docs/rotacao-segredos.md.

import { entrarComOidc } from '../src/lib/rotacao/infisical.js';
import {
  NOMES,
  dispararDeploy,
  rotacionarHubSecret,
  rotacionarResend,
} from '../src/lib/rotacao/rotacao.js';

const env = process.env;
const log = (m) => console.log(m);
const mascarar = (v) => console.log(`::add-mask::${v}`);

function obrigatoria(nome) {
  const v = env[nome]?.trim();
  if (!v) throw new Error(`Variável ${nome} não configurada no GitHub Actions.`);
  return v;
}

async function jwtDoGithub() {
  const url = obrigatoria('ACTIONS_ID_TOKEN_REQUEST_URL');
  const audiencia = env.INFISICAL_OIDC_AUDIENCE?.trim() || 'infisical';
  const res = await fetch(`${url}&audience=${encodeURIComponent(audiencia)}`, {
    headers: { Authorization: `Bearer ${obrigatoria('ACTIONS_ID_TOKEN_REQUEST_TOKEN')}` },
  });
  const corpo = await res.json().catch(() => null);
  if (!res.ok || !corpo?.value) throw new Error(`GitHub não emitiu o token OIDC (HTTP ${res.status}).`);
  return corpo.value;
}

async function main() {
  const [acao = 'redeploy', alvo = 'todos'] = process.argv.slice(2);
  const ambiente = env.INFISICAL_ENV?.trim() || 'prod';
  const sapf = { projectId: obrigatoria('INFISICAL_SAPF_PROJECT_ID'), environment: ambiente, path: '/' };
  const controle = { ...sapf, path: '/rotacao' };

  const infisical = await entrarComOidc({
    identityId: obrigatoria('INFISICAL_IDENTITY_ID'),
    jwt: await jwtDoGithub(),
    baseUrl: env.INFISICAL_URL?.trim() || undefined,
  });

  const sapfHook = await infisical.ler(controle, NOMES.sapfDeployHook);
  const hubHook = await infisical.ler(controle, NOMES.hubDeployHook);
  [sapfHook, hubHook].forEach((v) => v && mascarar(v));

  if (acao === 'redeploy') {
    await dispararDeploy(sapfHook, { nome: 'SAPF' });
    log('SAPF: deploy disparado.');
    if (hubHook) {
      await dispararDeploy(hubHook, { nome: 'hub-rowa' });
      log('Hub: deploy disparado.');
    }
    return;
  }
  if (acao !== 'rotacionar') throw new Error(`Ação desconhecida: ${acao}`);
  if (!['hub', 'resend', 'todos'].includes(alvo)) throw new Error(`Alvo desconhecido: ${alvo}`);

  const falhas = [];
  const posDeploy = [];
  let deploySapf = false;

  const executar = async (nome, fn) => {
    try {
      const r = await fn();
      deploySapf ||= !!r?.deploySapf;
      if (r?.depoisDoDeploy) posDeploy.push(r.depoisDoDeploy);
      log(`✓ ${nome}`);
    } catch (e) {
      falhas.push(nome);
      console.log(`::error title=Rotação ${nome}::${e.message}`);
    }
  };

  if (alvo === 'resend' || alvo === 'todos') {
    await executar('RESEND_API_KEY', () => rotacionarResend({ infisical, sapf, controle, mascarar, log }));
  }
  if (alvo === 'hub' || alvo === 'todos') {
    const hub = {
      projectId: obrigatoria('INFISICAL_HUB_PROJECT_ID'),
      environment: ambiente,
      path: env.INFISICAL_HUB_PATH?.trim() || '/',
    };
    await executar('SAPF_HUB_SECRET', () =>
      rotacionarHubSecret({ infisical, sapf, hub, hubUrl: obrigatoria('HUB_URL'), hubDeployHook: hubHook, mascarar, log }),
    );
  }

  if (deploySapf) {
    // Dá tempo ao Secret Sync de levar os valores novos à Vercel.
    await new Promise((r) => setTimeout(r, 120_000));
    await dispararDeploy(sapfHook, { nome: 'SAPF' });
    log('SAPF: deploy disparado com os segredos novos.');
    for (const fn of posDeploy) {
      try {
        await fn();
      } catch (e) {
        falhas.push('limpeza');
        console.log(`::error title=Limpeza pós-rotação::${e.message}`);
      }
    }
  }

  if (falhas.length) throw new Error(`Falhou: ${falhas.join(', ')}.`);
}

main().catch((e) => {
  console.log(`::error::${e.message}`);
  process.exit(1);
});

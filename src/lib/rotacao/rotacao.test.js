import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rotacionarHubSecret, rotacionarResend, NOMES } from './rotacao.js';
import { criarCliente } from './infisical.js';

const SAPF = { projectId: 'sapf', environment: 'prod', path: '/' };
const CONTROLE = { projectId: 'sapf', environment: 'prod', path: '/rotacao' };
const HUB = { projectId: 'hub', environment: 'prod', path: '/' };
const chave = (lugar, nome) => `${lugar.projectId}${lugar.path}:${nome}`;

function infisicalFalso(inicial = {}) {
  const dados = new Map(Object.entries(inicial));
  const escritas = [];
  return {
    dados,
    escritas,
    ler: async (lugar, nome) => dados.get(chave(lugar, nome)) ?? null,
    gravar: async (lugar, nome, valor) => {
      escritas.push(chave(lugar, nome));
      dados.set(chave(lugar, nome), valor);
    },
  };
}

/** Hub falso: aceita os segredos que estiverem "publicados" (após o deploy). */
function hubFalso(infisical, { publicaNoDeploy = true } = {}) {
  let publicados = [infisical.dados.get(chave(HUB, NOMES.hubSecret))];
  const chamadas = { deploys: 0 };
  const fetch = async (url, opts) => {
    if (url === 'https://deploy/hub') {
      chamadas.deploys++;
      if (publicaNoDeploy) {
        publicados = [NOMES.hubSecret, NOMES.hubSecretAnterior].map((n) => infisical.dados.get(chave(HUB, n)));
      }
      return { ok: true, status: 201 };
    }
    const token = opts.headers.Authorization.slice(7);
    return { status: publicados.includes(token) ? 400 : 401 };
  };
  return { fetch, chamadas };
}

const opcoesHub = (infisical, fetch) => ({
  infisical, sapf: SAPF, hub: HUB, hubUrl: 'https://hub', hubDeployHook: 'https://deploy/hub',
  fetch, esperar: async () => {}, gerar: () => 'NOVO', tentativas: 4,
});

test('hub: grava no Hub, espera o deploy aceitar e só então grava no SAPF', async () => {
  const inf = infisicalFalso({ [chave(SAPF, NOMES.hubSecret)]: 'VELHO', [chave(HUB, NOMES.hubSecret)]: 'VELHO' });
  const { fetch, chamadas } = hubFalso(inf);

  const r = await rotacionarHubSecret(opcoesHub(inf, fetch));

  assert.deepEqual(r, { deploySapf: true });
  assert.equal(chamadas.deploys, 1);
  assert.equal(inf.dados.get(chave(HUB, NOMES.hubSecret)), 'NOVO');
  assert.equal(inf.dados.get(chave(HUB, NOMES.hubSecretAnterior)), 'VELHO');
  assert.equal(inf.dados.get(chave(SAPF, NOMES.hubSecret)), 'NOVO');
  assert.equal(inf.escritas.at(-1), chave(SAPF, NOMES.hubSecret), 'o SAPF é o último a mudar');
});

test('hub: se o Hub publicado não aceita o novo, o SAPF não muda', async () => {
  const inf = infisicalFalso({ [chave(SAPF, NOMES.hubSecret)]: 'VELHO', [chave(HUB, NOMES.hubSecret)]: 'VELHO' });
  const { fetch, chamadas } = hubFalso(inf, { publicaNoDeploy: false });

  await assert.rejects(rotacionarHubSecret(opcoesHub(inf, fetch)), /não aceitou o segredo novo/);
  assert.equal(inf.dados.get(chave(SAPF, NOMES.hubSecret)), 'VELHO');
  assert.equal(chamadas.deploys, 2, 'redispara o deploy no meio do prazo');
});

test('hub: retoma uma execução interrompida sem gerar outro segredo', async () => {
  const inf = infisicalFalso({
    [chave(SAPF, NOMES.hubSecret)]: 'VELHO',
    [chave(HUB, NOMES.hubSecret)]: 'NOVO_ANTERIOR',
    [chave(HUB, NOMES.hubSecretAnterior)]: 'VELHO',
  });
  const { fetch } = hubFalso(inf);

  await rotacionarHubSecret({ ...opcoesHub(inf, fetch), gerar: () => assert.fail('não deveria gerar') });
  assert.equal(inf.dados.get(chave(SAPF, NOMES.hubSecret)), 'NOVO_ANTERIOR');
});

test('hub: estado divergente sem relação aborta sem gravar nada', async () => {
  const inf = infisicalFalso({ [chave(SAPF, NOMES.hubSecret)]: 'A', [chave(HUB, NOMES.hubSecret)]: 'B' });
  const { fetch } = hubFalso(inf);

  await assert.rejects(rotacionarHubSecret(opcoesHub(inf, fetch)), /Estado inesperado/);
  assert.deepEqual(inf.escritas, []);
});

function resendFalso() {
  const chamadas = [];
  const fetch = async (url, opts) => {
    chamadas.push({ url, method: opts.method, body: opts.body && JSON.parse(opts.body) });
    if (opts.method === 'POST') return { ok: true, status: 201, json: async () => ({ id: 'id-novo', token: 're_novo' }) };
    return { ok: true, status: 200 };
  };
  return { fetch, chamadas };
}

test('resend: cria a chave, desloca os IDs e apaga a de duas rotações atrás só depois', async () => {
  const inf = infisicalFalso({
    [chave(CONTROLE, NOMES.resendAdmin)]: 're_admin',
    [chave(CONTROLE, NOMES.resendKeyId)]: 'id-atual',
    [chave(CONTROLE, NOMES.resendKeyIdAnterior)]: 'id-velho',
  });
  const { fetch, chamadas } = resendFalso();

  const r = await rotacionarResend({ infisical: inf, sapf: SAPF, controle: CONTROLE, fetch, hoje: new Date('2027-01-01') });

  assert.equal(inf.dados.get(chave(SAPF, NOMES.resendKey)), 're_novo');
  assert.equal(inf.dados.get(chave(CONTROLE, NOMES.resendKeyId)), 'id-novo');
  assert.equal(inf.dados.get(chave(CONTROLE, NOMES.resendKeyIdAnterior)), 'id-atual');
  assert.deepEqual(chamadas[0].body, { name: 'sapf-2027-01-01', permission: 'sending_access' });
  assert.equal(chamadas.length, 1, 'nada é apagado antes do deploy');

  await r.depoisDoDeploy();
  assert.equal(chamadas[1].method, 'DELETE');
  assert.match(chamadas[1].url, /\/api-keys\/id-velho$/);
});

test('resend: primeira rotação não apaga nada', async () => {
  const inf = infisicalFalso({ [chave(CONTROLE, NOMES.resendAdmin)]: 're_admin' });
  const { fetch } = resendFalso();

  const r = await rotacionarResend({ infisical: inf, sapf: SAPF, controle: CONTROLE, fetch });
  assert.equal(r.depoisDoDeploy, null);
  assert.equal(inf.dados.get(chave(CONTROLE, NOMES.resendKeyIdAnterior)), undefined);
});

test('infisical: grava com PATCH e cria com POST quando o segredo não existe', async () => {
  const metodos = [];
  const fetch = async (url, opts) => {
    metodos.push(opts.method);
    return { ok: opts.method === 'POST', status: opts.method === 'PATCH' ? 404 : 200 };
  };
  await criarCliente({ token: 't', fetch }).gravar(SAPF, 'X', 'v');
  assert.deepEqual(metodos, ['PATCH', 'POST']);
});

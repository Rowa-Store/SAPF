import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET } from './route.js';

test('health consulta o banco sem retornar dados nem detalhes de erro', async (t) => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, SUPABASE_URL: 'https://teste.invalid', SUPABASE_SERVICE_ROLE_KEY: '' };
  assert.equal((await GET()).status, 503);

  process.env.SUPABASE_SERVICE_ROLE_KEY = 'teste';
  const consulta = t.mock.method(globalThis, 'fetch', async () => new Response(null));
  const resposta = await GET();
  assert.equal(resposta.status, 200);
  assert.deepEqual(await resposta.json(), { ok: true });
  assert.equal(resposta.headers.get('cache-control'), 'no-store');
  const [url, opcoes] = consulta.mock.calls[0].arguments;
  assert.match(String(url), /notas_processadas\?select=id&limit=1/);
  assert.equal(opcoes.method, 'HEAD');
  assert.equal(opcoes.cache, 'no-store');
  assert.ok(opcoes.signal);

  consulta.mock.mockImplementation(async () => new Response('erro interno', { status: 401 }));
  const falha = await GET();
  assert.equal(falha.status, 503);
  assert.deepEqual(await falha.json(), { ok: false });
  assert.equal(falha.headers.get('cache-control'), 'no-store');
});

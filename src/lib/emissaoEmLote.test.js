import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitirEmLote } from './emissaoEmLote.js';

const semEspera = async () => {};

test('emite um por vez, na ordem, e separa emitidas de falhas', async () => {
  const chamadas = [];
  const r = await emitirEmLote(['a', 'b', 'c'], {
    esperar: semEspera,
    emitirUm: async (item) => {
      chamadas.push(item);
      return item === 'b' ? { ok: false, erro: 'recusada' } : { ok: true, corpo: { numeroNf: item } };
    },
  });
  assert.deepEqual(chamadas, ['a', 'b', 'c']);
  assert.deepEqual(r.emitidas.map((e) => e.item), ['a', 'c']);
  assert.deepEqual(r.falhas, [{ item: 'b', erro: 'recusada' }]);
  assert.equal(r.cancelado, false);
  assert.deepEqual(r.naoEnviadas, []);
});

test('no limite de chamadas espera e tenta a mesma nota de novo', async () => {
  let tentativas = 0;
  const esperas = [];
  const r = await emitirEmLote(['a'], {
    esperar: async (ms) => esperas.push(ms),
    esperaLimiteS: 3,
    emitirUm: async () => (++tentativas < 3 ? { ok: false, limite: true, erro: 'API Bloqueada' } : { ok: true, corpo: {} }),
  });
  assert.equal(tentativas, 3);
  assert.equal(r.emitidas.length, 1);
  assert.equal(esperas.reduce((s, ms) => s + ms, 0), 2 * 3000);
});

test('limite que não passa vira falha depois das tentativas', async () => {
  let tentativas = 0;
  const r = await emitirEmLote(['a'], {
    esperar: semEspera,
    tentativasNoLimite: 2,
    emitirUm: async () => {
      tentativas += 1;
      return { ok: false, limite: true, erro: 'API Bloqueada' };
    },
  });
  assert.equal(tentativas, 3);
  assert.deepEqual(r.falhas, [{ item: 'a', erro: 'API Bloqueada' }]);
});

test('cancelar para antes da próxima nota; a que estava no Tiny termina', async () => {
  let cancelado = false;
  const chamadas = [];
  const r = await emitirEmLote(['a', 'b', 'c'], {
    esperar: semEspera,
    deveParar: () => cancelado,
    emitirUm: async (item) => {
      chamadas.push(item);
      if (item === 'a') cancelado = true;
      return { ok: true, corpo: {} };
    },
  });
  assert.deepEqual(chamadas, ['a']);
  assert.deepEqual(r.emitidas.map((e) => e.item), ['a']);
  assert.deepEqual(r.naoEnviadas, ['b', 'c']);
  assert.equal(r.cancelado, true);
});

test('cancelar durante a espera do limite deixa a nota como não enviada', async () => {
  let cancelado = false;
  const r = await emitirEmLote(['a', 'b'], {
    esperar: async () => {
      cancelado = true;
    },
    deveParar: () => cancelado,
    emitirUm: async () => ({ ok: false, limite: true, erro: 'API Bloqueada' }),
  });
  assert.deepEqual(r.naoEnviadas, ['a', 'b']);
  assert.equal(r.falhas.length, 0);
  assert.equal(r.cancelado, true);
});

test('recusaPorLimite: 429 ou a mensagem do Tiny em outro status', async () => {
  const { recusaPorLimite } = await import('./emissaoEmLote.js');
  assert.equal(recusaPorLimite(Object.assign(new Error('x'), { status: 429 })), true);
  assert.equal(recusaPorLimite(Object.assign(new Error('API Bloqueada - Excedido o número de acessos a API'), { status: 422 })), true);
  assert.equal(recusaPorLimite(Object.assign(new Error('CNPJ inválido'), { status: 502 })), false);
});

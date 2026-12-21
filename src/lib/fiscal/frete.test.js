import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FRETE_DIVERGENCIA_MINIMA_REAIS,
  cepDeEntrega,
  freteDivergente,
  servicoDaFormaFrete,
} from './frete.js';

const base = { formaEnvio: 'C', pesoKg: '7.210' };

test('freteDivergente: frete zerado com estimativa positiva sempre aparece', () => {
  assert.deepEqual(freteDivergente({ ...base, cobrado: 0, estimado: 5 }), { divergente: true, diferenca: 5 });
});

test('freteDivergente: abaixo de max(R$ 10, 10%) não aparece', () => {
  // estimado 50 → limite R$ 10
  assert.equal(freteDivergente({ ...base, cobrado: 41, estimado: 50 }).divergente, false);
  assert.equal(freteDivergente({ ...base, cobrado: 40, estimado: 50 }).divergente, false); // exatamente 10: não passa
  assert.equal(freteDivergente({ ...base, cobrado: 39.9, estimado: 50 }).divergente, true);
  // estimado 300 → limite R$ 30 (10%)
  assert.equal(freteDivergente({ ...base, cobrado: 275, estimado: 300 }).divergente, false);
  assert.equal(freteDivergente({ ...base, cobrado: 260, estimado: 300 }).divergente, true);
  assert.equal(FRETE_DIVERGENCIA_MINIMA_REAIS, 10);
});

test('freteDivergente: cobrado a mais também aparece, com diferença negativa', () => {
  assert.deepEqual(freteDivergente({ ...base, cobrado: 100, estimado: 50 }), { divergente: true, diferenca: -50 });
});

test('freteDivergente: só com Correios, peso e estimativa', () => {
  assert.equal(freteDivergente({ ...base, formaEnvio: 'T', cobrado: 0, estimado: 80 }).divergente, false);
  assert.equal(freteDivergente({ ...base, formaEnvio: undefined, cobrado: 0, estimado: 80 }).divergente, false);
  assert.equal(freteDivergente({ ...base, pesoKg: null, cobrado: 0, estimado: 80 }).divergente, false);
  assert.deepEqual(freteDivergente({ ...base, cobrado: 0, estimado: null }), { divergente: false, diferenca: null });
  assert.equal(freteDivergente({ ...base, cobrado: 0, estimado: 0 }).divergente, false);
});

test('servicoDaFormaFrete lê o código do rótulo da Olist', () => {
  assert.equal(servicoDaFormaFrete('SEDEX CONTRATO AG (03220)'), '03220');
  assert.equal(servicoDaFormaFrete('PAC CONTRATO AG (03298)'), '03298');
  assert.equal(servicoDaFormaFrete(undefined), '03220');
});

test('cepDeEntrega só aceita 8 dígitos', () => {
  assert.equal(cepDeEntrega({ zip: '01310-100' }), '01310100');
  assert.equal(cepDeEntrega({ zip: '0131' }), null);
  assert.equal(cepDeEntrega(null), null);
});

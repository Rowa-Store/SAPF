import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FRETE_DIVERGENCIA_MINIMA_REAIS,
  cepDeEntrega,
  freteCotadoPeloShopify,
  freteDivergente,
  servicoDaFormaFrete,
} from './frete.js';

const base = { formaEnvio: 'C', pesoKg: '7.210', fonte: 'correios' };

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

// Regressão: o Hub sem resposta dos Correios devolve a fórmula de reserva
// (`source` 'estimated'), e o botão acusava "faltou cobrar R$ 1.102" (#90634,
// 164 kg, frete zerado) e "cobrado a mais R$ 628" (#90734, SEDEX do Shopify).
test('freteDivergente: cotação aproximada do Hub não aciona o botão', () => {
  assert.equal(freteDivergente({ ...base, fonte: 'estimated', cobrado: 0, estimado: 1102.72 }).divergente, false);
  assert.equal(freteDivergente({ ...base, fonte: 'estimated', cobrado: 851.4, estimado: 222.88 }).divergente, false);
  assert.equal(freteDivergente({ ...base, fonte: undefined, cobrado: 0, estimado: 80 }).divergente, false);
  // A diferença continua calculada, só não vira alerta.
  assert.equal(freteDivergente({ ...base, fonte: 'estimated', cobrado: 0, estimado: 80 }).diferenca, 80);
});

test('freteCotadoPeloShopify reconhece a integração dos Correios do Shopify', () => {
  assert.equal(freteCotadoPeloShopify({ title: 'SEDEX', source: 'Correios', code: 'correios_03220' }), true);
  assert.equal(freteCotadoPeloShopify({ title: 'PAC', source: 'Correios', code: 'correios_03298' }), true);
  assert.equal(freteCotadoPeloShopify({ title: 'SEDEX', source: 'shopify', code: 'custom' }), false);
  assert.equal(freteCotadoPeloShopify({ title: 'Frete grátis', source: 'shopify', code: 'custom' }), false);
  assert.equal(freteCotadoPeloShopify(null), false);
});

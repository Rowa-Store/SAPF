import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pesoDaNota } from './transporte.js';

test('pesoDaNota lê os formatos digitados no Shopify', () => {
  assert.equal(pesoDaNota('12,5'), '12.500');
  assert.equal(pesoDaNota('12.5'), '12.500');
  assert.equal(pesoDaNota('12,5 kg'), '12.500');
  assert.equal(pesoDaNota('1.250,3'), '1250.300');
  assert.equal(pesoDaNota('1.250.000'), '1250000.000');
  assert.equal(pesoDaNota('8'), '8.000');
  assert.equal(pesoDaNota(' 3,25kg '), '3.250');
});

test('pesoDaNota devolve null quando não há peso', () => {
  assert.equal(pesoDaNota(''), null);
  assert.equal(pesoDaNota(undefined), null);
  assert.equal(pesoDaNota(null), null);
  assert.equal(pesoDaNota('Não informado'), null);
  assert.equal(pesoDaNota('0'), null);
  assert.equal(pesoDaNota('0,0'), null);
});

test('pesoDaNota lê o metafield Weight (JSON) e converte para kg', () => {
  assert.equal(pesoDaNota('{"value":2.5,"unit":"KILOGRAMS"}'), '2.500');
  assert.equal(pesoDaNota('{"value":12500,"unit":"GRAMS"}'), '12.500');
  assert.equal(pesoDaNota('{"value":10,"unit":"POUNDS"}'), '4.536');
  assert.equal(pesoDaNota('{"value":16,"unit":"OUNCES"}'), '0.454');
  assert.equal(pesoDaNota({ value: 3, unit: 'KILOGRAMS' }), '3.000');
  assert.equal(pesoDaNota('{"value":0,"unit":"KILOGRAMS"}'), null);
  assert.equal(pesoDaNota('{"value":2,"unit":"XYZ"}'), null);
  assert.equal(pesoDaNota('{quebrado'), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PESO_CAIXA_G, descreverPeso, pesoDaNota, resolverPeso } from './transporte.js';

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

// ---------------------------------------------------------------------------
// resolverPeso — hierarquia: Hub → metafield peso → estimado pelo Shopify.
// ---------------------------------------------------------------------------

test('PESO_CAIXA_G espelha o hub-rowa (120 g)', () => {
  assert.equal(PESO_CAIXA_G, 120);
});

test('resolverPeso: peso_hub medido ganha de peso', () => {
  const r = resolverPeso({
    pesoHub: '{"value":7.21,"unit":"KILOGRAMS"}',
    pesoHubOrigem: 'medido',
    pesoMetafield: '12,5',
    totalWeightG: '6850',
    volumes: '3',
  });
  assert.equal(r.kg, '7.210');
  assert.equal(r.origem, 'hub_medido');
  assert.equal(descreverPeso(r), '7,210 kg — Hub (medido)');
});

test('resolverPeso: peso_hub calculado (ou sem origem) vira hub_calculado', () => {
  assert.equal(resolverPeso({ pesoHub: '{"value":7.21,"unit":"KILOGRAMS"}', pesoHubOrigem: 'calculado' }).origem, 'hub_calculado');
  assert.equal(resolverPeso({ pesoHub: '{"value":7.21,"unit":"KILOGRAMS"}' }).origem, 'hub_calculado');
});

test('resolverPeso: peso_hub vazio cai para o metafield peso', () => {
  const r = resolverPeso({ pesoHub: '', pesoHubOrigem: 'medido', pesoMetafield: '12,5', totalWeightG: '6850', volumes: '3' });
  assert.deepEqual(r, { kg: '12.500', origem: 'metafield', detalhe: 'metafield peso' });
  assert.equal(descreverPeso(r), '12,500 kg — metafield peso');
});

test('resolverPeso: metafield peso em JSON (GRAMS e KILOGRAMS) e texto livre', () => {
  assert.equal(resolverPeso({ pesoMetafield: '{"value":12500,"unit":"GRAMS"}' }).kg, '12.500');
  assert.equal(resolverPeso({ pesoMetafield: '{"value":2.5,"unit":"KILOGRAMS"}' }).kg, '2.500');
  assert.equal(resolverPeso({ pesoMetafield: '12,5' }).kg, '12.500');
  // peso_hub também aceita GRAMS.
  assert.equal(resolverPeso({ pesoHub: '{"value":7210,"unit":"GRAMS"}' }).kg, '7.210');
});

test('resolverPeso: sem Hub nem metafield, peças do Shopify + 120 g por volume', () => {
  const r = resolverPeso({ pesoHub: '', pesoMetafield: '', totalWeightG: '6850', volumes: '3 volumes' });
  assert.equal(r.kg, '7.210');
  assert.equal(r.origem, 'shopify_estimado');
  assert.equal(r.detalhe, '6,850 kg de peças + 3 × 120 g');
  assert.equal(r.volumesLidos, true);
  assert.equal(descreverPeso(r), '7,210 kg — estimado Shopify (6,850 kg de peças + 3 × 120 g)');
});

test('resolverPeso: volumes ilegíveis contam como 1 e o detalhe avisa', () => {
  const r = resolverPeso({ totalWeightG: 6850, volumes: 'Não informado' });
  assert.equal(r.kg, '6.970');
  assert.equal(r.volumes, 1);
  assert.equal(r.volumesLidos, false);
  assert.match(r.detalhe, /1 × 120 g/);
  assert.match(r.detalhe, /volumes não informados/);
});

test('resolverPeso: totalWeight zero dá sem_peso', () => {
  assert.deepEqual(resolverPeso({ pesoHub: '', pesoMetafield: '', totalWeightG: '0', volumes: '2' }), { kg: null, origem: 'sem_peso' });
  assert.deepEqual(resolverPeso({}), { kg: null, origem: 'sem_peso' });
  assert.match(descreverPeso({ kg: null, origem: 'sem_peso' }), /^sem peso/);
});

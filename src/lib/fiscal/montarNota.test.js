import test from 'node:test';
import assert from 'node:assert/strict';
import { NATUREZA_CONTRIBUINTE, NATUREZA_VAREJO, ajustarAoDocumento, montarNotaAtacado } from './montarNota.js';
import { cpfValido } from '../utils.js';

const dinheiro = (amount) => ({ shopMoney: { amount } });
const pedido = (documento) => ({
  name: '#1',
  customer: { displayName: 'Cliente' },
  customAttributes: [{ key: 'info_document', value: documento }],
  lineItems: [{ sku: 'A', title: 'Peça', quantity: 2, discountedUnitPriceSet: dinheiro('100.00') }],
  currentCartDiscountAmountSet: dinheiro('100.00'),
  currentShippingPriceSet: dinheiro('20.00'),
});

test('pedido B2B com CPF sai como pessoa física, não contribuinte e pelo valor pago', () => {
  const { payload, alertas } = montarNotaAtacado(pedido('529.982.247-25'), 'outro');
  const nota = payload.nota_fiscal;
  assert.equal(nota.cliente.cpf_cnpj, '52998224725');
  assert.equal(nota.cliente.tipo_pessoa, 'F');
  assert.equal(nota.natureza_operacao, NATUREZA_VAREJO);
  assert.equal(nota.itens[0].item.valor_unitario, '100.00');
  assert.equal(nota.valor_desconto, '100.00');
  assert.ok(!alertas.some((a) => a.includes('CPF')));
});

test('pedido B2B com CNPJ continua contribuinte, sem o desconto do carrinho', () => {
  const nota = montarNotaAtacado(pedido('48372567000115'), 'atacado').payload.nota_fiscal;
  assert.equal(nota.cliente.tipo_pessoa, 'J');
  assert.equal(nota.natureza_operacao, NATUREZA_CONTRIBUINTE);
  assert.equal(nota.itens[0].item.valor_unitario, '50.00');
  assert.equal(nota.valor_desconto, undefined);
});

test('CPF digitado na conferência troca o tipo de pessoa e a natureza', () => {
  const { payload } = montarNotaAtacado(pedido('48372567000115'), 'atacado');
  payload.nota_fiscal.cliente.cpf_cnpj = '529.982.247-25';
  const nota = ajustarAoDocumento(payload).nota_fiscal;
  assert.equal(nota.cliente.tipo_pessoa, 'F');
  assert.equal(nota.natureza_operacao, NATUREZA_VAREJO);
});

test('dígitos verificadores do CPF', () => {
  assert.equal(cpfValido('529.982.247-25'), true);
  assert.equal(cpfValido('52998224724'), false);
  assert.equal(cpfValido('11111111111'), false);
});

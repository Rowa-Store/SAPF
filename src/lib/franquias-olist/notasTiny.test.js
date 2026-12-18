import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  dataIsoParaTiny,
  dataTinyParaIso,
  normalizarNotaPesquisa,
  notaAutorizada,
  prepararNotasDoCliente,
  selecaoInicial,
} from './notasTiny.js';

const CNPJ = '12345678000195';
const nf = (extra) => ({
  nota_fiscal: {
    id: '1001',
    tipo: 'S',
    numero: '24511',
    serie: '1',
    data_emissao: '10/12/2026',
    cliente: { nome: 'Franquia Jundiaí', cpf_cnpj: '12.345.678/0001-95' },
    valor: '1500.50',
    valor_produtos: '1500.50',
    situacao: '7',
    descricao_situacao: 'Emitida DANFE',
    chave_acesso: '35261200000000000000550010000245111000000000',
    ...extra,
  },
});

test('datas: Tiny ↔ input date', () => {
  assert.equal(dataTinyParaIso('10/12/2026'), '2026-12-10');
  assert.equal(dataTinyParaIso(''), '');
  assert.equal(dataIsoParaTiny('2026-01-05'), '05/01/2026');
  assert.equal(dataIsoParaTiny('05/01/2026'), '');
});

test('situação: só autorizada tem XML', () => {
  for (const s of ['2', '6', '7', '8']) assert.ok(notaAutorizada({ situacao: s }), s);
  for (const s of ['1', '3', '4', '5', '9', '10']) assert.ok(!notaAutorizada({ situacao: s }), s);
  assert.ok(notaAutorizada({ situacao: 'Autorizada' }));
  assert.ok(!notaAutorizada({ situacao: 'Cancelada' }));
});

test('normaliza a nota da pesquisa no formato do XML', () => {
  const n = normalizarNotaPesquisa(nf());
  assert.equal(n.numero, '024.511');
  assert.equal(n.emissao, '2026-12-10');
  assert.equal(n.cnpj, CNPJ);
  assert.equal(n.valor, 1500.5);
  assert.equal(n.autorizada, true);
});

test('prepara a lista: filtra CNPJ e entrada, tira repetida, marca lote e ordena', () => {
  const brutas = [
    nf({ id: '1', numero: '100', data_emissao: '01/11/2026' }),
    nf({ id: '2', numero: '101', data_emissao: '05/12/2026', chave_acesso: 'CH2' }),
    nf({ id: '2', numero: '101', data_emissao: '05/12/2026' }), // página repetida
    nf({ id: '3', numero: '102', cliente: { cpf_cnpj: '99999999000199' } }), // outro cliente
    nf({ id: '4', numero: '103', tipo: 'E' }), // entrada
    nf({ id: '5', numero: '104', situacao: '3', descricao_situacao: 'Cancelada' }),
  ];
  const lotes = [
    { id: 'L1', criado_em: '2026-11-02T10:00:00Z', status: 'importado_olist', notas: ['000.100'], chaves: [] },
    { id: 'L2', criado_em: '2026-12-06T10:00:00Z', status: 'gerado', notas: [], chaves: ['CH2'] },
  ];
  const notas = prepararNotasDoCliente(brutas, CNPJ, lotes);
  assert.deepEqual(notas.map((n) => n.id), ['5', '2', '1']);
  assert.equal(notas.find((n) => n.id === '1').lote.id, 'L1');
  assert.equal(notas.find((n) => n.id === '2').lote.id, 'L2');
  // importado na Olist e cancelada ficam de fora; gerado (não importado) entra
  assert.deepEqual(selecaoInicial(notas), ['2']);
});

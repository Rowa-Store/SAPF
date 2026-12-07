import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerPecas, lerNumeros, pecasDoRascunho, grupoDoRascunho, ordenarTamanhos, montarRelatorio, filtrarRelatorio } from './pecasEmRascunhos.js';

const PECAS = ['Regata Frente Única', 'Top Heart Halter Bicolor'];

function rascunho(extra) {
  return { nome: '#D1', aberto: true, criado: '2026-12-01T10:00:00Z', cliente: 'X', pedido: null, itens: [], ...extra };
}

test('lerPecas: uma por linha, sem vazios nem repetidos (ignora acento e caixa)', () => {
  assert.deepEqual(lerPecas(' Regata Frente Única \n\nregata frente unica\nTop Heart\n'), ['Regata Frente Única', 'Top Heart']);
});

test('acha a peça pelo modelo, sem acento, caixa nem ordem das palavras; só com as mesmas palavras', () => {
  const r = rascunho({
    itens: [
      { produto: 'Regata Frente Única - Preto', tamanho: 'P', quantidade: 2 },
      { produto: 'Top Heart Bicolor Halter - Off/Bege', tamanho: 'M', quantidade: 1 },
      { produto: 'Regata Frente Única Longa - Preto', tamanho: 'P', quantidade: 5 },
      { produto: 'Top Heart Bicolor - Marrom / Marrom', tamanho: 'G', quantidade: 3 },
    ],
  });
  assert.deepEqual(pecasDoRascunho(r, PECAS), [
    { peca: 'Regata Frente Única', cor: 'Preto', tamanho: 'P', quantidade: 2 },
    { peca: 'Top Heart Halter Bicolor', cor: 'Off/Bege', tamanho: 'M', quantidade: 1 },
  ]);
});

test('grupo: aberto, pedido pendente, enviado; cancelado ou sem pedido fica fora', () => {
  assert.equal(grupoDoRascunho(rascunho()), 'aberto');
  const pedido = { nome: '#1', enviado: false, cancelado: false };
  assert.equal(grupoDoRascunho(rascunho({ aberto: false, pedido })), 'pendente');
  assert.equal(grupoDoRascunho(rascunho({ aberto: false, pedido: { ...pedido, enviado: true } })), 'enviado');
  assert.equal(grupoDoRascunho(rascunho({ aberto: false, pedido: { ...pedido, cancelado: true } })), 'cancelado');
  assert.equal(grupoDoRascunho(rascunho({ aberto: false })), 'cancelado');
});

test('tamanhos na ordem da grade, desconhecidos no fim', () => {
  assert.deepEqual(ordenarTamanhos(['G', 'Único', 'PP', 'M', 'P', 'M']), ['PP', 'P', 'M', 'G', 'Único']);
});

test('montarRelatorio soma por peça/cor/tamanho em cada grupo', () => {
  const p = (cor, tamanho, quantidade, peca = PECAS[0]) => ({ peca, cor, tamanho, quantidade });
  const rascunhos = [
    rascunho({ nome: '#D2', criado: '2026-12-02T00:00:00Z', pecas: [p('Preto', 'P', 2), p('Preto', 'M', 1)] }),
    rascunho({ nome: '#D1', pecas: [p('Preto', 'P', 1), p('Off', 'G', 4, PECAS[1])] }),
    rascunho({ nome: '#D3', aberto: false, pedido: { nome: '#9', enviado: true, cancelado: false }, pecas: [p('Bege', 'P', 3)] }),
    rascunho({ nome: '#D4', aberto: false, pedido: { nome: '#8', enviado: false, cancelado: true }, pecas: [p('Bege', 'P', 7)] }),
  ];
  const rel = montarRelatorio(rascunhos, PECAS);
  assert.deepEqual(rel.tamanhos, ['P', 'M', 'G']);
  const [aberto, pendente, enviado] = rel.grupos;
  assert.deepEqual(aberto.rascunhos.map((r) => r.nome), ['#D1', '#D2']);
  assert.equal(aberto.total, 8);
  assert.deepEqual(aberto.resumo, [
    { peca: PECAS[0], cor: 'Preto', porTamanho: { P: 3, M: 1 }, total: 4 },
    { peca: PECAS[1], cor: 'Off', porTamanho: { G: 4 }, total: 4 },
  ]);
  assert.equal(pendente.rascunhos.length, 0);
  assert.equal(enviado.total, 3);
  assert.deepEqual(rel.cancelados.map((r) => [r.nome, r.total]), [['#D4', 7]]);
  assert.deepEqual(rel.porPeca, { [PECAS[0]]: 14, [PECAS[1]]: 4 });
});

test('lerNumeros: rascunhos e pedidos com ou sem #, sem repetidos; o resto é inválido', () => {
  assert.deepEqual(lerNumeros('d48213, #88595\n88595;#D1  abc #D'), {
    validos: ['#D48213', '#88595', '#D1'],
    invalidos: ['abc', '#D'],
  });
});

test('filtrarRelatorio: só rascunhos, só pedidos ou os dois; cancelados só com pedidos', () => {
  const item = { produto: 'Regata Frente Única - Preto', tamanho: 'P', quantidade: 1 };
  const comPecas = (r) => ({ ...r, pecas: pecasDoRascunho(r, PECAS) });
  const relatorio = montarRelatorio(
    [
      comPecas(rascunho({ nome: '#D1', itens: [item] })),
      comPecas(rascunho({ nome: '#D2', aberto: false, pedido: { nome: '#2', enviado: false, cancelado: false }, itens: [item] })),
      comPecas(rascunho({ nome: '#D3', aberto: false, pedido: { nome: '#3', enviado: false, cancelado: true }, itens: [item] })),
    ],
    PECAS
  );
  const chaves = (tipos) => filtrarRelatorio(relatorio, tipos).grupos.map((g) => g.chave);
  assert.deepEqual(chaves(['rascunho']), ['aberto']);
  assert.deepEqual(chaves(['pedido']), ['pendente', 'enviado']);
  assert.deepEqual(chaves(['rascunho', 'pedido']), ['aberto', 'pendente', 'enviado']);
  assert.equal(filtrarRelatorio(relatorio, ['rascunho']).cancelados.length, 0);
  assert.equal(filtrarRelatorio(relatorio, ['pedido']).cancelados.length, 1);
});

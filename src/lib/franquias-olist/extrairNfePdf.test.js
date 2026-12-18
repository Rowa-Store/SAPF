import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  agruparLinhas,
  acharCabecalho,
  brNum,
  fmtNf,
  extrairDePalavras,
  palavrasDoTexto,
  textoDasPalavras,
  totalProdutos,
} from './extrairNfePdf.js';

// Monta palavras de uma linha: [[texto, x0], ...] no mesmo `top`.
function linha(top, pares) {
  return pares.map(([text, x0]) => ({ text, x0, top }));
}

const CABECALHO = linha(300, [
  ['CÓDIGO', 30],
  ['PRODUTO', 60],
  ['DESCRIÇÃO', 100],
  ['DO', 140],
  ['PRODUTO', 150],
  ['NCM/SH', 250],
  ['CST', 280],
  ['CFOP', 300],
  ['UN', 320],
  ['QUANT', 340],
  ['VALOR', 370],
  ['UNIT', 390],
  ['VALOR', 410],
  ['TOTAL', 430],
]);

function itemLinha(top, { cod = [['ABC123', 30]], desc = [['Top', 100], ['Preto', 115]], ncm = '61091000', qtd = '2,0000', vun = '50,00', vtot = '100,00' } = {}) {
  return linha(top, [
    ...cod,
    ...desc,
    [ncm, 250],
    ['0102', 280],
    ['5.102', 300],
    ['UN', 320],
    [qtd, 340],
    [vun, 370],
    [vtot, 410],
  ]);
}

function pagina1(extra = [], { total = '100,00', rotulo = true } = {}) {
  const topo = [
    ...linha(20, [['Nº', 400], ['022.181', 415]]),
    ...linha(30, [['SÉRIE:', 400], ['1', 425]]),
    ...linha(40, [['CNPJ', 30], ['12.345.678/0001-90', 60]]),
    ...linha(60, [['CNPJ/CPF', 30], ['98.765.432/0001-10', 60]]),
    ...(rotulo ? linha(200, [['VALOR', 300], ['TOTAL', 320], ['DOS', 340], ['PRODUTOS', 355]]) : []),
    ...linha(210, [[total, 360]]),
  ];
  const palavras = [...topo, ...CABECALHO, ...extra];
  return { texto: textoDasPalavras(palavras), palavras };
}

test('brNum converte números no formato brasileiro', () => {
  assert.equal(brNum('1.234,56'), 1234.56);
  assert.equal(brNum('5,0000'), 5);
  assert.equal(brNum(' 12 '), 12);
  assert.equal(brNum('1.5'), 1.5);
  assert.equal(brNum(''), null);
  assert.equal(brNum('abc'), null);
});

test('fmtNf formata o número da nota', () => {
  assert.equal(fmtNf('22181'), '022.181');
  assert.equal(fmtNf('000.022.181'), '000022.181'); // como o Python: só o último ponto
  assert.equal(fmtNf(''), '');
  assert.equal(fmtNf(null), '');
});

test('agruparLinhas junta palavras com top a até 2,5 e ordena por x0', () => {
  const linhas = agruparLinhas([
    { text: 'b', x0: 50, top: 101 },
    { text: 'a', x0: 10, top: 100 },
    { text: 'c', x0: 5, top: 110 },
    { text: 'd', x0: 90, top: 102.4 },
  ]);
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].texto, 'a b d');
  assert.equal(linhas[1].texto, 'c');
});

test('acharCabecalho acha a linha e as colunas CÓDIGO, DESCRIÇÃO e NCM', () => {
  const linhas = agruparLinhas([...linha(10, [['NOTA', 10]]), ...CABECALHO]);
  const { indice, xs } = acharCabecalho(linhas);
  assert.equal(indice, 1);
  assert.deepEqual(xs, { cod: 30, desc: 100, ncm: 250 });
  assert.deepEqual(acharCabecalho(agruparLinhas(linha(10, [['NADA', 10]]))), { indice: null, xs: null });
});

test('lê uma linha de item com todos os campos', () => {
  const r = extrairDePalavras([pagina1(itemLinha(320))], 'nota.pdf');
  assert.equal(r.arquivo, 'nota.pdf');
  assert.equal(r.fonte, 'pdf');
  assert.equal(r.numero, '022.181');
  assert.equal(r.serie, '1');
  assert.equal(r.emitente.cnpj, '12.345.678/0001-90');
  assert.equal(r.destinatario.cnpj, '98.765.432/0001-10');
  assert.equal(r.itens.length, 1);
  assert.deepEqual(r.itens[0], {
    sku: 'ABC123',
    sku_bruto: 'ABC123',
    descricao: 'Top Preto',
    ncm: '61091000',
    cst: '0102',
    origem: 0,
    cfop: '5102',
    unidade: 'UN',
    quantidade: 2,
    valor_unitario: 50,
    valor_total: 100,
    v_desc: 0,
    gtin: '',
    continuacao_sku: '',
    pagina: 1,
  });
  assert.equal(r.valor_total_produtos, 100);
  assert.equal(r.soma_itens, 100);
  assert.deepEqual(r.avisos, []);
});

test('linha de continuação vai para continuacao_sku e para a descrição', () => {
  const r = extrairDePalavras([
    pagina1([...itemLinha(320), ...linha(328, [['-PRETO', 30], ['-', 45], ['M', 50], ['Bicolor', 100]])]),
  ]);
  assert.equal(r.itens[0].sku, 'ABC123');
  assert.equal(r.itens[0].continuacao_sku, '-PRETO-M');
  assert.equal(r.itens[0].descricao, 'Top Preto Bicolor');
});

test('código em dois pedaços na mesma linha: sku sem espaço, sku_bruto com espaço', () => {
  const r = extrairDePalavras([pagina1(itemLinha(320, { cod: [['ABC', 30], ['123', 60]] }))]);
  assert.equal(r.itens[0].sku, 'ABC123');
  assert.equal(r.itens[0].sku_bruto, 'ABC 123');
});

test('para de ler em DADOS ADICIONAIS', () => {
  const r = extrairDePalavras([
    pagina1([
      ...itemLinha(320),
      ...linha(340, [['DADOS', 30], ['ADICIONAIS', 60]]),
      ...itemLinha(360, { cod: [['XYZ', 30]] }),
    ]),
  ]);
  assert.equal(r.itens.length, 1);
  assert.equal(r.itens[0].sku, 'ABC123');
});

test('NCM fora da coluna não conta como item; linha incompleta vira aviso', () => {
  const r = extrairDePalavras([
    pagina1([
      ...itemLinha(320),
      // 8 dígitos na coluna de descrição: continuação, não item
      ...linha(330, [['12345678', 100]]),
      ...linha(340, [['ZZZ', 30], ['61091000', 250], ['0102', 280]]),
    ]),
  ]);
  assert.equal(r.itens.length, 1);
  assert.equal(r.itens[0].descricao, 'Top Preto 12345678');
  assert.match(r.avisos[0], /^pág 1: linha de item incompleta: ZZZ 61091000 0102$/);
});

test('item não continua na página seguinte', () => {
  const p2 = { texto: '', palavras: [...CABECALHO, ...linha(320, [['-SOBRA', 30]])] };
  const r = extrairDePalavras([pagina1(itemLinha(320)), p2]);
  assert.equal(r.itens[0].continuacao_sku, '');
});

test('totalProdutos acha o número abaixo do rótulo, na janela x0-80 .. x0+120', () => {
  const rotulo = linha(200, [['VALOR', 300], ['TOTAL', 320], ['DOS', 340], ['PRODUTOS', 355]]);
  assert.equal(totalProdutos([...rotulo, ...linha(210, [['1.234,56', 360]])]), 1234.56);
  // fora da janela à esquerda (x < 355 - 80) é ignorado; o da janela vale
  assert.equal(totalProdutos([...rotulo, ...linha(210, [['9,99', 200], ['7,00', 470]])]), 7);
  // só até 3 linhas abaixo
  assert.equal(
    totalProdutos([...rotulo, ...linha(210, [['x', 360]]), ...linha(220, [['y', 360]]), ...linha(230, [['z', 360]]), ...linha(240, [['5,00', 360]])]),
    null,
  );
  // número sem vírgula não serve
  assert.equal(totalProdutos([...rotulo, ...linha(210, [['100', 360]])]), null);
});

test('soma dos itens e avisos do total', () => {
  const dois = [...itemLinha(320), ...itemLinha(340, { cod: [['DEF', 30]], vtot: '0,10' })];
  let r = extrairDePalavras([pagina1(dois, { total: '100,10' })]);
  assert.equal(r.soma_itens, 100.1);
  assert.deepEqual(r.avisos, []);

  r = extrairDePalavras([pagina1(dois, { total: '150,00' })]);
  assert.deepEqual(r.avisos, [
    'Soma dos itens (100.10) diferente do total dos produtos (150.00). Algum item pode não ter sido lido.',
  ]);

  r = extrairDePalavras([pagina1(dois, { rotulo: false })]);
  assert.equal(r.valor_total_produtos, null);
  assert.deepEqual(r.avisos, ["Não achei o 'valor total dos produtos' na nota: confira a soma manualmente."]);

  r = extrairDePalavras([{ texto: '', palavras: [] }]);
  assert.deepEqual(r.itens, []);
  assert.equal(r.soma_itens, 0);
  assert.equal(r.avisos[0], 'Nenhum item encontrado no PDF. Peça o XML da nota.');
});

test('palavrasDoTexto separa itens do pdfjs em palavras no formato do pdfplumber', () => {
  const t = (x, y, s = 10) => [s, 0, 0, s, x, y];
  const items = [
    { str: 'NCM SH', transform: t(100, 700), width: 32, height: 10 },
    { str: ' ', transform: t(132, 700), width: 10, height: 0 },
    { str: 'CST', transform: t(150, 700), width: 19, height: 10 },
    { str: '-A', transform: t(169.5, 700), width: 9, height: 10 }, // colado em CST
  ];
  const ws = palavrasDoTexto(items, 800);
  assert.deepEqual(
    ws.map((w) => w.text),
    ['NCM', 'SH', 'CST-A'],
  );
  assert.equal(ws[0].x0, 100);
  assert.ok(ws[1].x0 > 120 && ws[1].x0 < 125);
  assert.ok(Math.abs(ws[0].top - (800 - 700 - 7.88)) < 1e-9);
  assert.equal(textoDasPalavras(ws), 'NCM SH CST-A');
});

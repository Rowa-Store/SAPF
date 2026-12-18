import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';

import { classificar, carregarCategorias } from './categoria.js';
import { chaveModelo, limparDescricao, slugSku } from './descricao.js';
import { extrairNfeXml, fmtNf } from './extrairNfeXml.js';
import { lerExportacaoOlist } from './lerExportacaoOlist.js';
import { montarLote, notasDuplicadas } from './montarLote.js';
import { COLUNAS, gerarPlanilhaOlist, matrizOlist, nomeBase, nomePlanilha } from './planilhaOlist.js';
import { relatorioMarkdown } from './relatorio.js';
import { candidatosSku, filtrosShopify, resolverSku } from './sku.js';
import { descontoDoMarkupPct, fmtNcm, lcp, lerMarkupOuDesconto, markupDoDesconto } from './util.js';
import { previaCategorias, validarNotas } from './validacao.js';

const regras = carregarCategorias();

// ---------------------------------------------------------------- SKU ----
test('SKU quebrado com espaço pela DANFE vira a forma sem espaço', () => {
  assert.deepEqual(resolverSku({ sku_bruto: '825012515425XL/ GG' }, {}), ['825012515425XL/GG', false]);
  assert.deepEqual(resolverSku({ sku_bruto: '82501251541XL/G G' }, {}), ['82501251541XL/GG', false]);
});

test('continuação do PDF entra no SKU', () => {
  const it = { sku_bruto: 'FY-', continuacao_sku: 'Z004113M/M' };
  assert.deepEqual(resolverSku(it, {}), ['FY-Z004113M/M', false]);
  assert.ok(candidatosSku(it).includes('FY- Z004113M/M'));
});

test('família com espaço real: candidatos com e sem espaço, e o Shopify decide', () => {
  const it = { sku_bruto: '4FSS23TFSHM376', continuacao_sku: '25M/M' };
  const c = candidatosSku(it);
  assert.equal(c[0], '4FSS23TFSHM376 25M/M');
  assert.ok(c.includes('4FSS23TFSHM37625M/M'));
  assert.deepEqual(resolverSku(it, {}), ['4FSS23TFSHM376 25M/M', false]);
  // se o Shopify só tem a forma sem espaço, ela vence
  assert.deepEqual(resolverSku({ sku_bruto: 'ABC 12' }, { ABC12: { preco: 1 } }), ['ABC12', true]);
  // case-insensitive devolve como o Shopify grafou
  assert.deepEqual(resolverSku({ sku_bruto: 'abc12' }, { ABC12: { preco: 1 } }), ['ABC12', true]);
});

test('filtros do Shopify em lotes', () => {
  const f = filtrosShopify(['A', 'B', 'C'], 2);
  assert.deepEqual(f, ["sku:'A' OR sku:'B'", "sku:'C'"]);
});

// ---------------------------------------------------------- descrição ----
test('cor repetida sai da descrição', () => {
  const d = limparDescricao('Macaquinho Nay - Azul Indigo - Azul Indigo - M');
  assert.equal(d.cor, 'Azul Indigo');
  assert.equal(d.tamanho, 'M');
  assert.equal(d.modelo, 'Macaquinho Nay');
  assert.equal(d.limpa, 'Macaquinho Nay - Azul Indigo - M');
});

test('tamanho minúsculo vira maiúsculo', () => {
  const d = limparDescricao('Calca Cool - Marrom - p');
  assert.equal(d.tamanho, 'P');
  assert.equal(d.cor, 'Marrom');
});

test('mesma chave de modelo com palavras em outra ordem', () => {
  assert.equal(chaveModelo('Top Heart Assimetrico'), chaveModelo('Top Assimetrico Heart'));
  assert.equal(chaveModelo('Faixa de Cabelo'), 'cabelo faixa');
  assert.equal(slugSku('Meia Canelada Rowá'), 'MEIA-CANELADA-ROWA');
});

// ---------------------------------------------------------- categoria ----
test('categoria pelo nome, não pelo NCM', () => {
  assert.deepEqual(classificar('Faixa de Cabelo', '62064000', regras), ['acessorios', 'nome']);
  assert.deepEqual(classificar('Kit Meias Rowa', '62064000', regras), ['acessorios', 'nome']);
  assert.deepEqual(classificar('Peça Nova', '61159600', regras), ['acessorios', 'NCM']);
  assert.deepEqual(classificar('Peça Nova', '61046200', regras), ['vestuario', 'NCM']);
  assert.deepEqual(classificar('Peça Nova', '99999999', regras), ['vestuario', 'indefinido']);
  assert.deepEqual(classificar('Legging Bolsa', '', regras), ['vestuario', 'nome']);
});

// ------------------------------------------------------------- markup ----
test('conversões entre desconto e markup', () => {
  assert.ok(Math.abs(markupDoDesconto(54.54) - 2.2) < 0.001);
  assert.equal(markupDoDesconto(50), 2);
  assert.equal(descontoDoMarkupPct(2.2), 54.54);
  assert.equal(descontoDoMarkupPct(2), 50);
  assert.equal(lerMarkupOuDesconto('2,2'), 2.2);
  assert.ok(Math.abs(lerMarkupOuDesconto('54,54%') - 2.2) < 0.001);
  assert.equal(lerMarkupOuDesconto('50'), 2);
  assert.ok(Math.abs(135.93 / 0.4546 - 299.0) < 1);
  assert.ok(Math.abs(249.95 * 2 - 499.9) < 0.001);
  assert.ok(Math.abs(140.86 * 2.2 - 309.9) < 1);
});

test('utilitários', () => {
  assert.equal(fmtNcm('62064000'), '6206.40.00');
  assert.equal(lcp(['AB12P', 'AB12M', 'AB12GG']), 'AB12');
  assert.equal(fmtNf('22181'), '022.181');
});

// ------------------------------------------------------------- XML ----
const xmlNota = ({ nNF = '22181', itens, dest = '12345678000199', tPag = '15', vDesc = '0.00' }) => {
  const dets = itens
    .map(
      (i, k) => `<det nItem="${k + 1}"><prod><cProd>${i.sku}</cProd><cEAN>${i.ean ?? 'SEM GTIN'}</cEAN><xProd>${i.desc}</xProd>` +
        `<NCM>${i.ncm ?? '62064000'}</NCM><CFOP>${i.cfop ?? '6102'}</CFOP><uCom>UN</uCom><qCom>${i.q}.0000</qCom>` +
        `<vUnCom>${i.v}</vUnCom><vProd>${(i.q * i.v).toFixed(2)}</vProd>${i.vDesc ? `<vDesc>${i.vDesc}</vDesc>` : ''}</prod>` +
        `<imposto><ICMS><ICMS00><orig>2</orig><CST>00</CST></ICMS00></ICMS></imposto></det>`
    )
    .join('');
  const vProd = itens.reduce((s, i) => s + i.q * i.v, 0).toFixed(2);
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe3525" versao="4.00">` +
    `<ide><serie>1</serie><nNF>${nNF}</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>` +
    `<emit><CNPJ>11111111000111</CNPJ><xNome>Rowa</xNome></emit><dest><CNPJ>${dest}</CNPJ><xNome>Franquia Teste</xNome></dest>` +
    `${dets}<total><ICMSTot><vProd>${vProd}</vProd><vDesc>${vDesc}</vDesc><vFrete>10.00</vFrete></ICMSTot></total>` +
    `<pag><detPag><tPag>${tPag}</tPag></detPag></pag></infNFe></NFe><protNFe><infProt><chNFe>35250000000000000000550010000221811000000001</chNFe></infProt></protNFe></nfeProc>`;
};

test('extrai o XML com cProd como texto, CST com origem, vDesc e tPag', () => {
  const n = extrairNfeXml(
    xmlNota({ itens: [{ sku: '0123', desc: 'Top  Heart - Preto - P', q: 2, v: 135.93, vDesc: '10.00', ean: '789' }], tPag: '90' }),
    'a.xml'
  );
  assert.equal(n.numero, '022.181');
  assert.equal(n.itens[0].sku, '0123');
  assert.equal(n.itens[0].cst, '200');
  assert.equal(n.itens[0].origem, 2);
  assert.equal(n.itens[0].descricao, 'Top Heart - Preto - P');
  assert.equal(n.itens[0].v_desc, 10);
  assert.equal(n.itens[0].gtin, '789');
  assert.deepEqual(n.t_pag, ['90']);
  assert.equal(n.chave.length, 44);
  assert.equal(n.soma_itens, 271.86);
  assert.equal(n.avisos.length, 0);
  const v = validarNotas([n], [{ cnpj: '12.345.678/0001-99', apelido: 'Teste' }]);
  assert.equal(v.bloqueios.length, 0);
  assert.equal(v.franquia.apelido, 'Teste');
  assert.ok(v.avisos.some((a) => a.includes('sem pagamento')));
});

test('validação bloqueia soma diferente e destinatários diferentes', () => {
  const a = extrairNfeXml(xmlNota({ itens: [{ sku: 'A1P', desc: 'Top A - Preto - P', q: 1, v: 10 }] }));
  const b = extrairNfeXml(xmlNota({ nNF: '22182', dest: '99999999000199', itens: [{ sku: 'A1P', desc: 'Top A - Preto - P', q: 1, v: 10 }] }));
  b.valor_total_produtos = 50;
  const v = validarNotas([a, b]);
  assert.ok(v.bloqueios.some((x) => x.includes('não bate')));
  assert.ok(v.bloqueios.some((x) => x.includes('destinatários diferentes')));
});

// ------------------------------------------------------------ montagem ----
const nota = (numero, itens, markups = { vestuario: 2.2, acessorios: 2 }) => ({
  numero,
  fonte: 'xml',
  destinatario: { cnpj: '1', nome: 'F' },
  markups,
  valor_total_produtos: itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0),
  soma_itens: Math.round(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0) * 100) / 100,
  avisos: [],
  itens: itens.map((i) => ({
    sku_bruto: i.sku,
    ncm: '62064000',
    origem: 2,
    valor_total: i.quantidade * i.valor_unitario,
    ...i,
  })),
});
const it = (sku, descricao, quantidade, valor_unitario, extra = {}) => ({ sku, descricao, quantidade, valor_unitario, ...extra });

test('pai pelo prefixo comum, filhos com Cor||Tamanho, preço do Shopify e custo da nota', () => {
  const r = montarLote({
    notas: [nota('022.181', [it('TOPHEARTP', 'Top Heart - Preto - P', 2, 135.93), it('TOPHEARTM', 'Top Heart - Preto - M', 1, 135.93)])],
    shopify: { TOPHEARTP: { preco: 299, barcode: '1' }, TOPHEARTM: { preco: 299, barcode: '2' } },
  });
  assert.deepEqual(r.bloqueios, []);
  const v = r.linhas.map((l) => [l['Código (SKU)'], l['Tipo do produto'], l['Código do pai'] ?? '', l['Variações'] ?? '', l.Estoque ?? '']);
  assert.deepEqual(v, [
    ['TOPHEART', 'V', '', '', ''],
    ['TOPHEARTP', 'S', 'TOPHEART', 'Cor:Preto||Tamanho:P', 2],
    ['TOPHEARTM', 'S', 'TOPHEART', 'Cor:Preto||Tamanho:M', 1],
  ]);
  assert.equal(r.linhas[1].Preço, 299);
  assert.equal(r.linhas[1]['Preço de custo'], 135.93);
  assert.equal(r.linhas[1]['NCM (Classificação fiscal)'], '6206.40.00');
  assert.equal(r.linhas[1]['GTIN/EAN'], undefined);
  assert.equal(r.divergencias.length, 0);
});

test('GTIN só quando a franquia pede (Rowex)', () => {
  const r = montarLote({
    notas: [nota('1', [it('CALCAP', 'Calca X - Preto - P', 1, 100), it('CALCAM', 'Calca X - Preto - M', 1, 100)])],
    shopify: { CALCAP: { preco: 220, barcode: '789P' }, CALCAM: { preco: 220, barcode: '789M' } },
    opcoes: { gtin: true },
  });
  assert.equal(r.linhas[1]['GTIN/EAN'], '789P');
  assert.equal(r.linhas[1]['GTIN/EAN tributável'], '789P');
});

test('divergência de preço mostra o markup real', () => {
  const r = montarLote({
    notas: [nota('1', [it('BOLSAD', 'Bolsa Daily - Preto', 1, 249.95)], { acessorios: 2.2 })],
    shopify: { BOLSAD: { preco: 499.9 } },
  });
  assert.equal(r.divergencias.length, 1);
  assert.ok(Math.abs(r.divergencias[0].markupReal - 2) < 0.001);
  // com o markup certo, não diverge
  const ok = montarLote({
    notas: [nota('1', [it('BOLSAD', 'Bolsa Daily - Preto', 1, 249.95)], { acessorios: 2 })],
    shopify: { BOLSAD: { preco: 499.9 } },
  });
  assert.equal(ok.divergencias.length, 0);
  // produto simples (1 item sem tamanho)
  assert.equal(ok.linhas.length, 1);
  assert.equal(ok.linhas[0]['Tipo do produto'], 'S');
  assert.equal(ok.linhas[0]._cat, 'acessorios');
});

test('markup não confirmado para a categoria bloqueia', () => {
  const r = montarLote({ notas: [nota('1', [it('MEIAX', 'Meia X - Branco', 1, 10)], { vestuario: 2.2 })] });
  assert.ok(r.bloqueios[0].includes('Acessórios'));
});

test('SKU do pai: dois modelos com o mesmo prefixo → prefixo + primeira palavra', () => {
  const r = montarLote({
    notas: [
      nota('1', [
        it('1824ZPYAP', 'Blusa Ana - Azul - P', 1, 50),
        it('1824ZPYAM', 'Blusa Ana - Azul - M', 1, 50),
        it('1824ZPYBP', 'Calca Bia - Azul - P', 1, 50),
        it('1824ZPYBM', 'Calca Bia - Azul - M', 1, 50),
      ]),
    ],
  });
  const pais = r.linhas.filter((l) => l['Tipo do produto'] === 'V').map((l) => l['Código (SKU)']);
  assert.deepEqual(pais, ['1824ZPYA', '1824ZPYB']);
  const r2 = montarLote({
    notas: [
      nota('1', [
        it('1824ZPY-P', 'Blusa Ana - Azul - P', 1, 50),
        it('1824ZPY-M', 'Blusa Ana - Azul - M', 1, 50),
        it('1824ZPY-GP', 'Calca Bia - Verde - P', 1, 50),
        it('1824ZPY-GM', 'Calca Bia - Verde - M', 1, 50),
      ]),
    ],
  });
  const pais2 = r2.linhas.filter((l) => l['Tipo do produto'] === 'V').map((l) => [l['Código (SKU)'], l.Descrição]);
  // "1824ZPY" (Blusa) está contido em "1824ZPY-G" (Calça): a Calça vai pelo nome
  assert.deepEqual(pais2, [
    ['1824ZPY', 'Blusa Ana'],
    ['CALCA-BIA', 'Calca Bia'],
  ]);
});

test('SKU do pai: mesmo prefixo exato em dois modelos vira prefixo-NOME', () => {
  const r = montarLote({
    notas: [
      nota('1', [
        it('G-S9282P', 'Blusa Ana - Azul - P', 1, 50),
        it('G-S9282GG', 'Blusa Ana - Azul - GG', 1, 50),
        it('G-S9282M', 'Short Bia - Azul - M', 1, 50),
        it('G-S9282G', 'Short Bia - Azul - G', 1, 50),
      ]),
    ],
  });
  const pais = r.linhas.filter((l) => l['Tipo do produto'] === 'V').map((l) => l['Código (SKU)']);
  assert.deepEqual(pais, ['G-S9282-BLUSA', 'G-S9282-SHORT']);
});

test('SKU do pai curto → nome do modelo; pai existente na conta tem prioridade', () => {
  const r = montarLote({
    notas: [nota('1', [it('MC1', 'Meia Canelada Rowa - Branco - U', 1, 10), it('MC2', 'Meia Canelada Rowa - Preto - U', 1, 10)])],
  });
  assert.equal(r.linhas[0]['Código (SKU)'], 'MEIA-CANELADA-ROWA');
  const r2 = montarLote({
    notas: [nota('1', [it('MC1', 'Meia Canelada Rowa - Branco - U', 1, 10), it('MC2', 'Meia Canelada Rowa - Preto - U', 1, 10)])],
    existentes: { skus: ['MC1', 'PAI-MEIA'], paiDe: { MC1: 'PAI-MEIA' }, paiPorModelo: {}, estoque: { MC1: 3 } },
  });
  assert.equal(r2.linhas[0]['Código (SKU)'], 'PAI-MEIA');
  assert.equal(r2.resumoGrupos[0].origemPai, 'existente');
  // MC1 já existe: vai para o inventário com saldo 3 + 1
  assert.deepEqual(r2.inventario.map((i) => [i.sku, i.saldo]), [['MC1', 4]]);
  const r3 = montarLote({
    notas: [nota('1', [it('X1P', 'Top Heart Assimetrico - Preto - P', 1, 10), it('X1M', 'Top Assimetrico Heart - Preto - M', 1, 10)])],
    existentes: { skus: ['PAI-TOP'], paiDe: {}, paiPorModelo: { [chaveModelo('Top Heart Assimetrico')]: 'PAI-TOP' }, estoque: {} },
  });
  assert.equal(r3.linhas[0]['Código (SKU)'], 'PAI-TOP');
  assert.ok(r3.revisar.some((x) => x.tipo === 'grupo'));
});

test('conflito de SKU com espaço: sai da planilha, ou usa o SKU da conta', () => {
  const base = {
    notas: [nota('1', [it('4FSS23TFSHM37625M/M', 'Bermuda Bicolor - Preto - M', 2, 100), it('4FSS23TFSHM37625P/P', 'Bermuda Bicolor - Preto - P', 1, 100)])],
    ajustes: { prefixosComEspaco: [], descricoes: {}, precosManuais: [] },
    existentes: { skus: ['4FSS23TFSHM376 25M/M'], paiDe: {}, paiPorModelo: {}, estoque: { '4FSS23TFSHM376 25M/M': 5 } },
  };
  const r = montarLote(base);
  assert.equal(r.conflitos.length, 1);
  assert.equal(r.conflitos[0].naConta[0], '4FSS23TFSHM376 25M/M');
  assert.equal(r.conflitos[0].estoqueConta, 5);
  assert.ok(!r.linhas.some((l) => l['Código (SKU)'] === '4FSS23TFSHM37625M/M'));
  const r2 = montarLote({ ...base, decisoes: { usarSkuExistente: { '4FSS23TFSHM37625M/M': '4FSS23TFSHM376 25M/M' } } });
  assert.equal(r2.conflitos.length, 0);
  assert.ok(r2.linhas.some((l) => l['Código (SKU)'] === '4FSS23TFSHM376 25M/M'));
  assert.deepEqual(r2.inventario.map((i) => i.saldo), [7]);
});

test('notas duplicadas são detectadas', () => {
  const a = nota('022.006', [it('A1P', 'Top A - Preto - P', 1, 10)]);
  const b = nota('022.090', [it('A1P', 'Top A - Preto - P', 1, 10)]);
  assert.deepEqual(notasDuplicadas([a, b]), [['022.006', '022.090']]);
  assert.deepEqual(montarLote({ notas: [a, b] }).duplicadas, [['022.006', '022.090']]);
});

test('variações iguais no mesmo pai bloqueiam a geração', () => {
  const r = montarLote({
    notas: [nota('1', [it('AAAAA-1P', 'Top Lua - Preto - P', 1, 10), it('AAAAA-2P', 'Top Lua - Preto - P', 1, 10)])],
  });
  assert.equal(r.variacoesIguais.length, 1);
  assert.deepEqual(r.variacoesIguais[0].skus, ['AAAAA-1P', 'AAAAA-2P']);
  assert.ok(r.bloqueios.some((b) => b.includes('variações iguais')));
});

test('custo líquido com vDesc, brinde fora do custo médio', () => {
  const r = montarLote({
    notas: [
      nota('1', [it('TOPAP', 'Top A - Preto - P', 2, 100, { v_desc: 20 }), it('TOPAM', 'Top A - Preto - M', 1, 100)]),
      nota('2', [it('TOPAP', 'Top A - Preto - P', 1, 1)]),
    ],
  });
  const p = r.linhas.find((l) => l['Código (SKU)'] === 'TOPAP');
  // (200 - 20) + 1 = 181 / 3
  assert.equal(p['Preço de custo'], 60.33);
  assert.equal(r.brindes.length, 1);
  const r2 = montarLote({
    notas: [
      nota('1', [it('TOPAP', 'Top A - Preto - P', 2, 100, { v_desc: 20 }), it('TOPAM', 'Top A - Preto - M', 1, 100)]),
      nota('2', [it('TOPAP', 'Top A - Preto - P', 1, 1)]),
    ],
    decisoes: { ignorarNoCusto: ['2|TOPAP'] },
  });
  assert.equal(r2.linhas.find((l) => l['Código (SKU)'] === 'TOPAP')['Preço de custo'], 90);
  assert.equal(r2.linhas.find((l) => l['Código (SKU)'] === 'TOPAP').Estoque, 3);
});

test('sem Shopify ou preço 0: preço do mesmo modelo e custo, depois manual, depois markup', () => {
  const r = montarLote({
    notas: [
      nota('1', [
        it('TOPBP', 'Top B - Preto - P', 1, 100),
        it('TOPBM', 'Top B - Preto - M', 1, 100),
        it('YA-001122P', 'Saia Y - Azul - P', 1, 150),
        it('YA-001122M', 'Saia Y - Azul - M', 1, 150),
      ]),
    ],
    shopify: { TOPBP: { preco: 219.9 }, TOPBM: { preco: 0 }, 'YA-001122P': { preco: 0 } },
  });
  const preco = (s) => r.linhas.find((l) => l['Código (SKU)'] === s).Preço;
  assert.equal(preco('TOPBM'), 219.9);
  assert.equal(preco('YA-001122P'), 369.9);
  assert.equal(preco('YA-001122M'), 369.9);
  assert.ok(r.precosSemShopify.every((p) => p.origem));
});

test('descrição corrigida por SKU (sku_ajustes)', () => {
  const r = montarLote({ notas: [nota('1', [it('7774778863427', 'Meia Canelada Rowa Marrom e Branco', 1, 10)])] });
  assert.equal(r.linhas[0].Descrição, 'Meia Canelada Rowa - Marrom e Branco');
  assert.equal(r.linhas[0]._cat, 'acessorios');
});

test('liquidação: preço quase igual ao custo', () => {
  const r = montarLote({
    notas: [nota('1', [it('REGJUJUP', 'Regata Juju - Preto - P', 1, 95), it('REGJUJUM', 'Regata Juju - Preto - M', 1, 95)])],
    shopify: { REGJUJUP: { preco: 99.9 }, REGJUJUM: { preco: 99.9 } },
  });
  assert.equal(r.liquidacao.length, 2);
});

test('vestuário e acessórios em planilhas separadas; prévia por nota', () => {
  const n = nota('1', [it('LEGP', 'Legging X - Preto - P', 1, 100), it('LEGM', 'Legging X - Preto - M', 1, 100), it('GARR1', 'Garrafa Rowa - Rosa', 2, 30)]);
  const r = montarLote({ notas: [n] });
  assert.deepEqual(Object.keys(r.porCategoria).sort(), ['acessorios', 'vestuario']);
  const pv = previaCategorias([n]);
  assert.equal(pv.porNota[0].categorias.acessorios.pecas, 2);
  assert.equal(pv.porNota[0].categorias.vestuario.modelos, 1);
  const md = relatorioMarkdown(r, { base: 'produtos_X_NF1' });
  assert.ok(md.includes('## Modelos: Acessórios'));
});

// ------------------------------------------------------------ planilha ----
test('cabeçalho idêntico ao modelo_olist.xls e .xls legível', () => {
  const modelo = XLSX.read(readFileSync(new URL('../../../docs/referencia-danfe-olist/assets/modelo_olist.xls', import.meta.url)));
  const hdr = XLSX.utils.sheet_to_json(modelo.Sheets[modelo.SheetNames[0]], { header: 1 })[0];
  assert.equal(COLUNAS.length, 64);
  assert.deepEqual(COLUNAS, hdr);

  const r = montarLote({
    notas: [nota('1', [it('7774778863427P', 'Top Lua - Preto - P', 1, 10), it('7774778863427M', 'Top Lua - Preto - M', 1, 10)])],
  });
  const buf = gerarPlanilhaOlist(r.linhas);
  const lida = XLSX.read(buf);
  assert.equal(lida.SheetNames[0], 'Planilha 1');
  const m = XLSX.utils.sheet_to_json(lida.Sheets['Planilha 1'], { header: 1 });
  assert.deepEqual(m[0], COLUNAS);
  assert.equal(m.length, 4);
  assert.equal(matrizOlist(r.linhas)[1][0], null); // ID em branco

  // a exportação lida de volta reconhece pai, filhos e estoque
  const ex = lerExportacaoOlist(buf, 'x.xls');
  assert.ok(ex.skus.includes('7774778863427P'));
  assert.equal(ex.paiDe['7774778863427P'], r.linhas[0]['Código (SKU)']);
  assert.equal(ex.estoque['7774778863427M'], 1);
  assert.equal(ex.paiPorModelo[chaveModelo('Top Lua')], r.linhas[0]['Código (SKU)']);
});

test('nome dos arquivos igual ao da skill original', () => {
  const base = nomeBase('Jundiaí', ['024.511', '024.619']);
  assert.equal(base, 'produtos_JUNDIAI_NF024511-024619');
  assert.equal(nomePlanilha(base, 'vestuario'), 'produtos_JUNDIAI_NF024511-024619_olist_vestuario.xls');
  assert.equal(nomePlanilha(base, 'acessorios'), 'produtos_JUNDIAI_NF024511-024619_olist_acessorios.xls');
});

test('nome dos arquivos fica abaixo de 100 caracteres mesmo com muitas notas', () => {
  const numeros = Array.from({ length: 40 }, (_, i) => `0${29000 + i * 7}`.replace(/^(\d{3})/, '$1.'));
  const base = nomeBase('Franquia Com Um Nome Muito Comprido De Verdade Ltda', numeros);
  assert.equal(base, 'produtos_FRANQUIA_COM_UM_NOME_MUIT_NF029000-029273_40NFs');
  const nomes = [
    nomePlanilha(base, 'acessorios'),
    nomePlanilha(base, 'vestuario'),
    `${base.replace(/^produtos_/, 'inventario_')}.xls`,
    `relatorio_${base.replace(/^produtos_/, '')}.md`,
  ];
  for (const n of nomes) assert.ok(n.length < 100, `${n} (${n.length})`);
});

// Testes da leitura da transportadora no XML da NF-e: `npm test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehCorreios, faltantesDaTransportadora, transportadoraDoXml } from './transportadoraDaNota.js';

const XML = `<nfeProc><NFe><infNFe><transp><modFrete>0</modFrete><transporta>
  <CNPJ>44433407000188</CNPJ><xNome>TRANSPEROLA TRANSPORTES &amp; LOGISTICA</xNome><IE>336123456111</IE>
  <xEnder>RUA DAS FLORES, 100</xEnder><xMun>GUARULHOS</xMun><UF>sp</UF>
</transporta><vol><qVol>2</qVol></vol></transp></infNFe></NFe><protNFe/></nfeProc>`;

test('lê a transportadora do bloco <transporta>, decodificando entidades', () => {
  assert.deepEqual(transportadoraDoXml(XML), {
    nome: 'TRANSPEROLA TRANSPORTES & LOGISTICA',
    cnpj: '44433407000188',
    ie: '336123456111',
    endereco: 'RUA DAS FLORES, 100',
    cidade: 'GUARULHOS',
    uf: 'SP',
  });
});

test('nota sem transportador volta null; IE ISENTO vira vazia', () => {
  assert.equal(transportadoraDoXml('<transp><modFrete>9</modFrete></transp>'), null);
  const isenta = transportadoraDoXml('<transporta><CNPJ>1</CNPJ><xNome>X</xNome><IE>ISENTO</IE></transporta>');
  assert.equal(isenta.ie, '');
});

test('reconhece os Correios pela raiz do CNPJ ou pelo nome', () => {
  assert.equal(ehCorreios({ nome: 'EMPRESA BRASILEIRA DE CORREIOS E TELEGRAFOS', cnpj: '' }), true);
  assert.equal(ehCorreios({ nome: 'ECT', cnpj: '34028316002980' }), true);
  assert.equal(ehCorreios({ nome: 'TRANSPEROLA', cnpj: '44433407000188' }), false);
});

test('aponta o que falta para cadastrar', () => {
  assert.deepEqual(faltantesDaTransportadora(transportadoraDoXml(XML)), []);
  assert.deepEqual(faltantesDaTransportadora({ nome: 'X', cnpj: '123', uf: 'SP' }), ['CNPJ', 'endereço', 'cidade']);
});

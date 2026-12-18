// Gera os XMLs sintéticos de exemplo (NF-e fictícias, CNPJs inválidos de
// propósito) usados pelo teste de paridade com os scripts Python. Rode:
//   node docs/referencia-danfe-olist/exemplos/gerar-exemplos.mjs

import { writeFileSync } from 'node:fs';

const aqui = new URL('.', import.meta.url);

function xml({ nNF, itens }) {
  const dets = itens
    .map(
      ([sku, desc, ncm, q, v, cst = '200'], k) =>
        `<det nItem="${k + 1}"><prod><cProd>${sku}</cProd><cEAN>SEM GTIN</cEAN><xProd>${desc}</xProd><NCM>${ncm}</NCM>` +
        `<CFOP>6102</CFOP><uCom>UN</uCom><qCom>${q}.0000</qCom><vUnCom>${v.toFixed(2)}</vUnCom><vProd>${(q * v).toFixed(2)}</vProd></prod>` +
        `<imposto><ICMS><ICMS00><orig>${cst[0]}</orig><CST>${cst.slice(1)}</CST></ICMS00></ICMS></imposto></det>`
    )
    .join('');
  const tot = itens.reduce((s, [, , , q, v]) => s + Math.round(q * v * 100), 0) / 100;
  return (
    `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe000${nNF}" versao="4.00">` +
    `<ide><serie>1</serie><nNF>${nNF}</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>` +
    `<emit><CNPJ>00000000000100</CNPJ><xNome>EMITENTE EXEMPLO</xNome></emit>` +
    `<dest><CNPJ>00000000000200</CNPJ><xNome>FRANQUIA EXEMPLO</xNome></dest>${dets}` +
    `<total><ICMSTot><vProd>${tot.toFixed(2)}</vProd><vDesc>0.00</vDesc><vFrete>0.00</vFrete></ICMSTot></total>` +
    `<pag><detPag><tPag>15</tPag></detPag></pag></infNFe></NFe></nfeProc>`
  );
}

// NF 1: vestuário + acessório misturados, cor repetida, palavras fora de ordem,
// prefixos iguais, família com espaço real, faixa com NCM de roupa.
writeFileSync(
  new URL('nf900001.xml', aqui),
  xml({
    nNF: 900001,
    itens: [
      ['MACNAY01P', 'Macaquinho Nay - Azul Indigo - Azul Indigo - P', '61044200', 2, 135.93],
      ['MACNAY01M', 'Macaquinho Nay - Azul Indigo - Azul Indigo - M', '61044200', 3, 135.93],
      ['TOPHA22P', 'Top Heart Assimetrico - Preto - P', '61124100', 1, 90.86],
      ['TOPHA22M', 'Top Assimetrico Heart - Preto - M', '61124100', 2, 90.86],
      ['1824ZPYP', 'Blusa Lina - Branco - P', '61061000', 1, 140.86],
      ['1824ZPYGG', 'Blusa Lina - Branco - GG', '61061000', 1, 140.86],
      ['1824ZPYM', 'Short Lina - Branco - M', '61046200', 2, 99.95],
      ['1824ZPYG', 'Short Lina - Branco - G', '61046200', 1, 99.95],
      ['4FSS23TFSHM37625M/M', 'Bermuda Bicolor - Preto - M', '62034200', 2, 113.59],
      ['4FSS23TFSHM37625G/G', 'Bermuda Bicolor - Preto - G', '62034200', 1, 113.59],
      ['FXCAB01', 'Faixa de Cabelo - Preto', '62064000', 4, 22.68],
      ['FXCAB02', 'Faixa de Cabelo - Rosa', '62064000', 2, 22.68],
    ],
  })
);
// NF 2: acessórios (meias, bolsa), produto simples, SKU repetido da NF 1 e
// uma peça que não está no Shopify (preço calculado).
writeFileSync(
  new URL('nf900002.xml', aqui),
  xml({
    nNF: 900002,
    itens: [
      ['MC-ROWA-BR', 'Meia Canelada Rowa - Branco - U', '61159600', 6, 17.45],
      ['MC-ROWA-PT', 'Meia Canelada Rowa - Preto - U', '61159600', 6, 17.45],
      ['BOLSADAILY', 'Bolsa Daily - Preto', '62064000', 1, 249.95],
      ['MACNAY01M', 'Macaquinho Nay - Azul Indigo - Azul Indigo - M', '61044200', 1, 135.93],
      ['NOVO123P', 'Jaqueta Nova - Verde - P', '62019300', 1, 200.0],
      ['NOVO123M', 'Jaqueta Nova - Verde - M', '62019300', 1, 200.0],
    ],
  })
);
console.log('ok');

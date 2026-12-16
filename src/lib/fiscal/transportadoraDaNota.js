// transportadoraDaNota.js — lê a transportadora de uma NF-e já autorizada,
// para sugerir o cadastro (/pedidos/transportadoras, "Buscar nas NFs") dos
// clientes que ainda saem pelos Correios. A fonte é o XML autorizado (bloco
// <transp><transporta>), não o JSON do nota.fiscal.obter: é o que foi de fato
// para a SEFAZ, com CNPJ, IE e endereço completos.

import { somenteDigitos } from '../utils.js';

/** Raiz do CNPJ dos Correios (Empresa Brasileira de Correios e Telégrafos). */
const RAIZ_CNPJ_CORREIOS = '34028316';

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodificar(texto) {
  return String(texto ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, nome) => ENTIDADES[nome])
    .trim();
}

function tag(xml, nome) {
  const m = xml.match(new RegExp(`<${nome}>([\\s\\S]*?)</${nome}>`));
  return m ? decodificar(m[1]) : '';
}

/**
 * Transportadora do XML da NF-e: `{ nome, cnpj, ie, endereco, cidade, uf }`,
 * ou null quando a nota não tem transportador (ou ele não tem nome nem CNPJ).
 * CPF (transportador pessoa física) volta em `cnpj` também — quem chama
 * confere, porque o cadastro só aceita CNPJ.
 */
export function transportadoraDoXml(xml) {
  const bloco = String(xml ?? '').match(/<transporta>([\s\S]*?)<\/transporta>/)?.[1];
  if (!bloco) return null;

  const t = {
    nome: tag(bloco, 'xNome'),
    cnpj: somenteDigitos(tag(bloco, 'CNPJ') || tag(bloco, 'CPF')),
    ie: tag(bloco, 'IE').toUpperCase() === 'ISENTO' ? '' : somenteDigitos(tag(bloco, 'IE')),
    endereco: tag(bloco, 'xEnder'),
    cidade: tag(bloco, 'xMun'),
    uf: tag(bloco, 'UF').toUpperCase(),
  };
  return t.nome || t.cnpj ? t : null;
}

/** true para os Correios — que já são o padrão e não entram no cadastro. */
export function ehCorreios(t) {
  if (!t) return false;
  if (somenteDigitos(t.cnpj).startsWith(RAIZ_CNPJ_CORREIOS)) return true;
  return /correios/i.test(String(t.nome ?? ''));
}

/** Campos que faltam para a transportadora poder ser cadastrada (mesma regra
 *  de validarTransportadora). Lista vazia = pode cadastrar. */
export function faltantesDaTransportadora(t) {
  const faltam = [];
  if (!t?.nome) faltam.push('nome');
  if (somenteDigitos(t?.cnpj).length !== 14) faltam.push('CNPJ');
  if (!t?.endereco) faltam.push('endereço');
  if (!t?.cidade) faltam.push('cidade');
  if (!t?.uf) faltam.push('UF');
  return faltam;
}

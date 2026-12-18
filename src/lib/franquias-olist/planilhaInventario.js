// planilhaInventario.js — [MELHORIA] planilha de Inventário de estoque da
// Olist (Estoque → Inventário → Importar por planilha) para os SKUs que JÁ
// existem na conta da franquia: a importação de produtos só define o estoque
// de SKUs novos. Saldo final = estoque da exportação + quantidade do lote.
// ID e GTIN ficam em branco (a Olist casa pelo código).

import { matrizOlist, xlsDaMatriz } from './planilhaOlist.js';

export const COLUNAS_INVENTARIO = ['ID', 'Produto', 'Código (SKU)', 'GTIN/EAN', 'Localização', 'Saldo em estoque'];

export function matrizInventario(inventario) {
  return [COLUNAS_INVENTARIO, ...inventario.map((i) => [null, i.descricao, i.sku, null, null, i.saldo])];
}

export function gerarPlanilhaInventario(inventario) {
  return xlsDaMatriz(matrizInventario(inventario));
}

export { matrizOlist };

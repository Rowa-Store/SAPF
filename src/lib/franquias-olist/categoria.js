// categoria.js — vestuário ou acessórios, pelo NOME do modelo.
//
// O NCM não é confiável aqui (a Faixa de Cabelo e a Bolsa Daily saíram com
// 6206.40.00, igual às roupas). Ordem: 1ª palavra do modelo → qualquer
// palavra → prefixo do NCM (o mais longo vence: 6115 meias = acessório antes
// de 61 = vestuário) → vestuário, para revisão. Porte de classificar() do
// montar_planilha.py; as listas são as de references/categorias.json.

import { norm } from './util.js';

export const CATS = ['vestuario', 'acessorios'];
export const NOME_CAT = { vestuario: 'Vestuário', acessorios: 'Acessórios' };

/** Cópia de docs/referencia-danfe-olist/references/categorias.json. */
export const CATEGORIAS_PADRAO = {
  acessorios: {
    palavras: [
      'bolsa', 'mala', 'mochila', 'necessaire', 'nécessaire', 'ecobag', 'sacola', 'pochete', 'carteira', 'porta',
      'bone', 'viseira', 'chapeu', 'gorro', 'bandana', 'tiara', 'faixa', 'headband', 'munhequeira',
      'elastico', 'scrunchie', 'presilha', 'prendedor', 'piranha',
      'meia', 'meiao', 'luva', 'luvas', 'cinto',
      'garrafa', 'garrafinha', 'squeeze', 'copo', 'caneca', 'toalha', 'tapete', 'colchonete',
      'chaveiro', 'oculos', 'mascara', 'strap', 'corda', 'kit',
    ],
    ncm_prefixos: ['6115', '6116', '6117', '6214', '6217', '6505', '6506', '4202', '6305', '6307', '9617', '3924', '3926', '7013', '7323', '7615', '9004', '4203', '6302'],
  },
  vestuario: {
    palavras: [
      'legging', 'calca', 'short', 'shorts', 'bermuda', 'saia', 'saia-short', 'jogger',
      'top', 'cropped', 'regata', 'camiseta', 'camisa', 'blusa', 'body', 'polo', 'sueter', 'tricot',
      'macacao', 'macaquinho', 'vestido', 'conjunto',
      'jaqueta', 'casaco', 'moletom', 'colete', 'corta-vento', 'kimono',
      'biquini', 'maio', 'sutia', 'bra', 'calcinha', 'cueca',
    ],
    ncm_prefixos: ['61', '62'],
  },
};

/** Regras prontas para classificar: palavras normalizadas e prefixos só com dígitos. */
export function carregarCategorias(d = CATEGORIAS_PADRAO) {
  const out = {};
  for (const c of CATS) {
    out[c] = {
      palavras: new Set((d[c]?.palavras ?? []).map(norm)),
      ncm: (d[c]?.ncm_prefixos ?? []).map((x) => String(x).replace(/\D/g, '')),
    };
  }
  return out;
}

/** "acessório", "Acessorios", "aces" → 'acessorios'; "roupa"/"vest…" → 'vestuario'. */
export function normCat(c) {
  const n = norm(c);
  if (n.startsWith('aces')) return 'acessorios';
  if (n.startsWith('vest') || n.startsWith('roup')) return 'vestuario';
  throw new Error(`categoria desconhecida: ${c} (use vestuario ou acessorios)`);
}

/**
 * Categoria do modelo e o motivo: 'nome', 'nome (palavra do meio)', 'NCM'
 * ou 'indefinido' (foi para vestuário por padrão).
 * @returns {[string, string]}
 */
export function classificar(modelo, ncm, regras) {
  const pal = norm(modelo).match(/[a-z0-9-]+/g) ?? [];
  if (pal.length) {
    for (const c of CATS) if (regras[c].palavras.has(pal[0])) return [c, 'nome'];
  }
  for (const c of CATS) {
    if (pal.slice(1).some((p) => regras[c].palavras.has(p))) return [c, 'nome (palavra do meio)'];
  }
  const d = String(ncm ?? '').replace(/\D/g, '');
  let melhor = null;
  for (const c of CATS) {
    for (const px of regras[c].ncm) {
      // max((len, cat)) do Python: no empate de tamanho, vence a categoria de maior nome.
      if (d.startsWith(px) && (!melhor || px.length > melhor[0] || (px.length === melhor[0] && c > melhor[1]))) {
        melhor = [px.length, c];
      }
    }
  }
  if (melhor) return [melhor[1], 'NCM'];
  return ['vestuario', 'indefinido'];
}

// validacao.js — confere as notas antes de montar (passo 2 da tela) e mostra
// o que cada nota tem de vestuário e de acessórios (passo 3, porte do
// classificar_lote.py).

import { CATS, carregarCategorias, classificar } from './categoria.js';
import { chaveModelo, limparDescricao } from './descricao.js';
import { digitos, norm } from './util.js';

const CFOPS_VENDA = new Set(['5102', '6102']);
const FOLGA_SOMA = 0.05;

/**
 * @param {object[]} notas extraídas
 * @param {object[]} franquias cadastro (client_exce): { cnpj, apelido, razao_social, ... }
 * @returns {{ bloqueios: string[], avisos: string[], destinatario: {cnpj,nome}|null, franquia: object|null }}
 */
export function validarNotas(notas, franquias = []) {
  const bloqueios = [];
  const avisos = [];
  if (!notas.length) return { bloqueios: ['Envie ao menos uma nota.'], avisos, destinatario: null, franquia: null };

  const chaves = new Map();
  for (const n of notas) {
    const rotulo = `NF ${n.numero || n.arquivo}`;
    if (!n.itens.length) bloqueios.push(`${rotulo}: nenhum item lido. Envie o XML da nota.`);
    if (n.valor_total_produtos === null || n.valor_total_produtos === undefined) {
      bloqueios.push(`${rotulo}: não achei o valor total dos produtos para conferir a soma. Envie o XML da nota.`);
    } else if (Math.abs(n.soma_itens - n.valor_total_produtos) > FOLGA_SOMA) {
      const dif = n.valor_total_produtos - n.soma_itens;
      bloqueios.push(
        `${rotulo}: a soma dos itens (R$ ${n.soma_itens.toFixed(2)}) não bate com o total dos produtos ` +
          `(R$ ${n.valor_total_produtos.toFixed(2)}), diferença de R$ ${dif.toFixed(2)}. Algum item não foi lido: envie o XML.`
      );
    }
    const id = n.chave || `${n.numero}|${n.serie}|${digitos(n.emitente?.cnpj)}`;
    if (chaves.has(id)) bloqueios.push(`${rotulo} foi enviada duas vezes (${chaves.get(id)} e ${n.arquivo}).`);
    else chaves.set(id, n.arquivo);
    const cfops = [...new Set(n.itens.map((i) => i.cfop).filter(Boolean))].filter((c) => !CFOPS_VENDA.has(c));
    if (cfops.length) avisos.push(`${rotulo}: CFOP ${cfops.join(', ')} (esperado 5102 ou 6102). Confira se é mesmo uma venda.`);
    if ((n.t_pag ?? []).includes('90')) avisos.push(`${rotulo}: forma de pagamento "90 – sem pagamento". É bonificação?`);
    if (n.fonte === 'pdf') avisos.push(`${rotulo}: lida do PDF. Prefira o XML: o PDF quebra SKUs longos.`);
    for (const a of n.avisos ?? []) if (!/Soma dos itens|valor total dos produtos/.test(a)) avisos.push(`${rotulo}: ${a}`);
  }

  const dests = new Map();
  for (const n of notas) {
    const cnpj = digitos(n.destinatario?.cnpj);
    if (!dests.has(cnpj)) dests.set(cnpj, n.destinatario?.nome || '');
  }
  if (dests.size > 1) {
    bloqueios.push(
      `As notas são de destinatários diferentes (${[...dests].map(([c, nm]) => `${nm || '?'} ${c}`).join('; ')}). Um lote é de uma franquia só.`
    );
  }
  const [cnpj, nome] = [...dests][0];
  const franquia = franquias.find((f) => digitos(f.cnpj) === cnpj) ?? null;
  return { bloqueios, avisos, destinatario: { cnpj, nome }, franquia };
}

/**
 * Por nota, quantos modelos, peças e R$ de cada categoria; e os modelos que
 * foram para uma categoria pelo NCM ou pelo padrão (para a pessoa confirmar).
 */
export function previaCategorias(notas, categoriasForcadas = {}, regrasCategoria) {
  const regras = carregarCategorias(regrasCategoria);
  const forcar = {};
  for (const [k, v] of Object.entries(categoriasForcadas)) forcar[norm(k)] = v;
  const duvidas = new Map();
  const modelos = new Map();
  const porNota = notas.map((n) => {
    const tot = {};
    for (const it of n.itens) {
      const { modelo } = limparDescricao(it.descricao);
      let cat;
      let mot;
      if (forcar[norm(modelo)]) [cat, mot] = [forcar[norm(modelo)], 'forçada'];
      else [cat, mot] = classificar(modelo, it.ncm, regras);
      const t = (tot[cat] ??= { pecas: 0, valor: 0, modelos: new Set() });
      t.pecas += it.quantidade || 0;
      t.valor += it.valor_total || 0;
      t.modelos.add(chaveModelo(modelo));
      if (!modelos.has(modelo)) modelos.set(modelo, { modelo, categoria: cat, motivo: mot, ncm: it.ncm });
      if (mot === 'NCM' || mot === 'indefinido') duvidas.set(modelo, { modelo, categoria: cat, motivo: mot, ncm: it.ncm });
    }
    const categorias = {};
    for (const c of CATS) {
      if (tot[c]) categorias[c] = { pecas: tot[c].pecas, valor: Math.round(tot[c].valor * 100) / 100, modelos: tot[c].modelos.size };
    }
    return { numero: n.numero, categorias };
  });
  return { porNota, duvidas: [...duvidas.values()], modelos: [...modelos.values()] };
}

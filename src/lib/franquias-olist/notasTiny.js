// notasTiny.js — notas de venda já emitidas para um cliente, lidas da conta
// da matriz no Tiny (notas.fiscais.pesquisa.php), para a importação de produtos
// partir do CNPJ em vez de arquivos enviados. Aqui fica só o que não chama
// ninguém (normalizar a pesquisa, marcar o que já entrou em lote, datas),
// para a tela e os testes usarem; as chamadas estão em integrations/tiny.js.

import { fmtNf } from './extrairNfeXml.js';

// Códigos de `situacao` da API 2.0 (ver tiny.js): 2 Emitida, 6 Autorizada,
// 7 Emitida DANFE, 8 Registrada têm XML autorizado. Os demais (pendente,
// cancelada, rejeitada, denegada, aguardando SEFAZ) não entram na planilha.
const SITUACOES_AUTORIZADA = new Set(['2', '6', '7', '8']);

const digitos = (v) => String(v ?? '').replace(/\D+/g, '');

/** "dd/mm/aaaa" do Tiny → "aaaa-mm-dd" (ou '' se não for data). */
export function dataTinyParaIso(texto) {
  const m = String(texto ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** "aaaa-mm-dd" (input date) → "dd/mm/aaaa" (parâmetro do Tiny), ou ''. */
export function dataIsoParaTiny(iso) {
  const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** true quando a situação da pesquisa é de nota autorizada (tem XML). */
export function notaAutorizada(nf) {
  const codigo = String(nf?.situacao ?? '').trim();
  if (/^\d+$/.test(codigo)) return SITUACOES_AUTORIZADA.has(codigo);
  const texto = `${codigo} ${nf?.descricao_situacao ?? ''}`.toLowerCase();
  return /emitid|autorizad|registrad/.test(texto) && !/cancelad|denegad|rejeitad/.test(texto);
}

/**
 * Um item de `notas_fiscais` da pesquisa → o resumo que a tela mostra.
 * `numero` sai no mesmo formato do XML (fmtNf: "024.511"), que é o que o
 * histórico de lotes guarda.
 */
export function normalizarNotaPesquisa(bruta) {
  const nf = bruta?.nota_fiscal ?? bruta ?? {};
  return {
    id: String(nf.id ?? ''),
    numero: fmtNf(nf.numero),
    serie: String(nf.serie ?? ''),
    emissao: dataTinyParaIso(nf.data_emissao),
    cliente: nf.cliente?.nome ?? nf.nome ?? '',
    cnpj: digitos(nf.cliente?.cpf_cnpj ?? nf.cpf_cnpj),
    valor: Number(nf.valor) || 0,
    valorProdutos: nf.valor_produtos == null ? null : Number(nf.valor_produtos) || 0,
    situacao: String(nf.descricao_situacao ?? nf.situacao ?? ''),
    autorizada: notaAutorizada(nf),
    chave: digitos(nf.chave_acesso),
    tipo: String(nf.tipo ?? ''),
  };
}

/**
 * Lista final para a tela: só notas de saída para este CNPJ (o filtro do
 * Tiny é conferido de novo pelos dígitos), sem repetir id, da mais nova para
 * a mais antiga, cada uma com o lote em que já entrou (`lote`), se entrou.
 */
export function prepararNotasDoCliente(brutas, cnpj, lotes = []) {
  const alvo = digitos(cnpj);
  const vistas = new Set();
  const out = [];
  for (const b of brutas ?? []) {
    const n = normalizarNotaPesquisa(b);
    if (!n.id || vistas.has(n.id)) continue;
    if (n.tipo && n.tipo.toUpperCase() !== 'S') continue;
    if (alvo && n.cnpj && n.cnpj !== alvo) continue;
    vistas.add(n.id);
    const lote = (lotes ?? []).find(
      (l) => (n.chave && (l.chaves ?? []).map(digitos).includes(n.chave)) || (l.notas ?? []).includes(n.numero)
    );
    out.push({ ...n, lote: lote ? { id: lote.id, criado_em: lote.criado_em, status: lote.status } : null });
  }
  return out.sort((a, b) => (b.emissao || '').localeCompare(a.emissao || '') || b.numero.localeCompare(a.numero));
}

/**
 * O que vem marcado: notas autorizadas que ainda não entraram em lote
 * marcado como importado na Olist (essas dobrariam o estoque).
 */
export function selecaoInicial(notas) {
  return (notas ?? []).filter((n) => n.autorizada && n.lote?.status !== 'importado_olist').map((n) => n.id);
}

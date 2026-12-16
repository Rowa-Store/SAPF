// substituirPorNome.js — tira do caminho o cadastro antigo que ocupa o nome
// de um SKU novo. ESCREVE NA CONTA DE PRODUÇÃO.
//
// O produto.incluir do Tiny recusa um nome já usado ("Registro em duplicidade
// - nome do produto já cadastrado"): é o cadastro antigo do mesmo produto,
// com outro código (o SKU mudou no Shopify). A API v2 do Tiny não tem
// exclusão de produto, então o antigo é "excluído" pelo produto.alterar:
// vai para a situação E (excluído) — ou I (inativo), se o Tiny recusar o E —
// e ganha um nome com o código dele, o que libera o nome para o SKU novo.
//
// Só mexe em produto simples com o nome exato e com código que não seja um
// dos SKUs do produto no Shopify; variação de pai e duplicado ambíguo ficam
// como erro, para corrigir na Olist.

import { erroDeLimite, obterProduto, alterarProduto, produtosPorNome } from '@/lib/integrations/tiny';
import { cadastroParaAlterar } from '@/lib/olist/cadastroParaAlterar';

// Limite do nome do produto no Tiny.
const NOME_MAXIMO = 120;

const comparavel = (texto) =>
  String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const normalizarCodigo = (codigo) => String(codigo ?? '').trim().toUpperCase();

/** Nome que o cadastro antigo recebe, com o código dele, dentro do limite. */
function nomeDoAntigo(nome, codigo) {
  const sufixo = ` (excluído${codigo ? ` ${codigo}` : ''})`;
  return `${String(nome).slice(0, NOME_MAXIMO - sufixo.length).trimEnd()}${sufixo}`;
}

/**
 * Exclui (situação E, ou I) e renomeia os cadastros com o nome `nome`.
 * `manter`: códigos que não podem ser mexidos (os SKUs do produto).
 * Devolve os códigos antigos substituídos. Sobe erro se não achar o que
 * excluir ou se o que achou não puder ser mexido; o limite de chamadas sobe
 * como está, para a tela esperar e tentar de novo.
 */
export async function excluirCadastroComONome(nome, { manter = [] } = {}, conta = null) {
  const alvo = comparavel(nome);
  const protegidos = new Set(manter.map(normalizarCodigo));
  const mesmos = (await produtosPorNome(nome, conta)).filter((p) => comparavel(p.nome) === alvo);
  if (!mesmos.length) throw new Error(`Nome já cadastrado, mas o cadastro antigo "${nome}" não foi achado na pesquisa.`);

  const bloqueio = mesmos.find((p) => protegidos.has(normalizarCodigo(p.codigo)));
  if (bloqueio) throw new Error(`O nome já é do SKU ${bloqueio.codigo}, deste mesmo produto — corrija na Olist.`);
  const variacao = mesmos.find((p) => p.tipoVariacao === 'V' || p.tipoVariacao === 'P');
  if (variacao) {
    throw new Error(
      `O nome é de ${variacao.tipoVariacao === 'P' ? 'um produto pai' : 'uma variação de produto pai'} ` +
        `(código ${variacao.codigo || 'sem código'}) — exclua na Olist.`
    );
  }

  const substituidos = [];
  for (const p of mesmos) {
    const cadastro = await obterProduto(p.id, conta);
    if (!cadastro) throw new Error(`Cadastro antigo ${p.codigo || p.id} não encontrado no Tiny.`);
    const novoNome = nomeDoAntigo(cadastro.nome ?? nome, cadastro.codigo);
    try {
      await alterarProduto(p.id, cadastroParaAlterar(cadastro, { nome: novoNome, situacao: 'E' }), conta);
    } catch (e) {
      if (erroDeLimite(e.message)) throw e;
      // O Tiny não aceitou o E: fica inativo, com o nome liberado.
      await alterarProduto(p.id, cadastroParaAlterar(cadastro, { nome: novoNome, situacao: 'I' }), conta);
    }
    substituidos.push(cadastro.codigo || String(p.id));
  }
  return substituidos;
}

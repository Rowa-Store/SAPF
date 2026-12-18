// acessos.js — que papel abre que página e que API. Fonte única para o
// middleware (que barra) e para o menu/tela inicial (que só mostram o que o
// papel abre).
//
// O papel de cada e-mail fica na tabela "acessos" do Supabase, editada pelo
// admin na tela /acessos (ver supabase/acessos.sql). /acessos não está em
// nenhuma regra abaixo: só o admin abre.

import { AREAS } from './navegacao.js';

/** Rotas que qualquer usuário logado abre, seja qual for o papel. */
const LIVRES = ['/'];

/** Rotas que só alguns papéis abrem (além do admin), mesmo dentro da área
 *  de outro papel: a contagem de emissões fica no B2C, mas o papel varejo
 *  não a vê. Vale antes de REGRAS. */
const RESTRITAS = [{ rotas: ['/varejo/emissoes', '/api/varejo/emissoes'], papeis: ['gerente'] }];

// Cada regra é um prefixo de caminho (vale ele e tudo abaixo) ou uma RegExp.
const REGRAS = {
  financeiro: [
    '/pedidos', // B2B, com transportadoras, clientes e a tela do rascunho
    '/rascunhos', // endereço antigo, redireciona para /pedidos
    '/boletos',
    '/transferencias',
    '/pecas', // peças em rascunhos
    '/api/pedidos',
    '/api/boletos',
    '/api/transferencias',
    '/api/pecas',
    '/api/transportadoras', // cadastro e troca de transportadora no rascunho
    '/api/franquias', // cadastro de clientes franqueados
    '/api/importacao-produtos', // NF-e de venda à franquia → planilha de produtos da Olist
  ],
  varejo: [
    '/varejo',
    '/api/varejo',
    // A tela B2C cria o rascunho, emite, consulta a situação e baixa o DANFE
    // pelas rotas de /api/pedidos/[id] — só essas, não a lista B2B.
    /^\/api\/pedidos\/[^/]+\/(rascunho|emitir|situacao|danfe)$/,
  ],
  // Atacado vê as peças em rascunhos e, do B2B, só o cadastro de clientes
  // franqueados — com a lista de transportadoras, que alimenta a escolha no
  // formulário.
  // Também gera as planilhas de produtos da Olist das franquias (importação
  // de produtos), a partir das notas de venda para elas.
  atacado: [
    '/pecas',
    '/api/pecas',
    '/pedidos/clientes',
    '/api/franquias',
    /^\/api\/transportadoras$/,
    '/pedidos/importacao-produtos',
    '/api/importacao-produtos',
  ],
  // Gerente só VÊ o B2C e a contagem de emissões: a lista, a situação da
  // nota (que a lista confere sozinha) e o DANFE — sem preview, rascunho
  // nem emissão.
  gerente: [
    '/varejo',
    /^\/api\/varejo(\/emissoes)?$/,
    /^\/api\/pedidos\/[^/]+\/(situacao|danfe)$/,
  ],
};

export const PAPEIS = {
  admin: 'Administração',
  financeiro: 'Financeiro',
  varejo: 'Varejo',
  gerente: 'Gerente',
  atacado: 'Atacado',
};

function casa(regra, caminho) {
  if (regra instanceof RegExp) return regra.test(caminho);
  return caminho === regra || caminho.startsWith(`${regra}/`);
}

/** O papel abre esse caminho? Papel desconhecido ou ausente não abre nada além das rotas livres. */
export function podeAcessar(papel, caminho) {
  if (LIVRES.includes(caminho)) return true;
  if (papel === 'admin') return true;
  const restrita = RESTRITAS.find(({ rotas }) => rotas.some((r) => casa(r, caminho)));
  if (restrita) return restrita.papeis.includes(papel);
  return (REGRAS[papel] ?? []).some((r) => casa(r, caminho));
}

/**
 * Papel do usuário logado, lido da tabela "acessos" com a sessão dele. A
 * política de RLS só devolve a linha do próprio e-mail. Sem linha (ou erro
 * na consulta) → null, que não abre nada.
 */
export async function buscarPapel(supabase) {
  const { data, error } = await supabase.from('acessos').select('papel').maybeSingle();
  return error ? null : (data?.papel ?? null);
}

/** O papel só vê o B2C, sem criar rascunho nem emitir? */
export function somenteLeituraNoVarejo(papel) {
  return papel !== 'admin' && !podeAcessar(papel, '/api/pedidos/0/emitir');
}

/**
 * Áreas do menu que o papel abre, na ordem de AREAS. Quem não abre a página
 * principal da área, mas abre outra dela (`entradas`), entra por essa: o
 * atacado vê o B2B pelos clientes franqueados.
 */
export function areasDoPapel(papel) {
  return AREAS.flatMap(({ entradas = [], ...area }) => {
    const entrada = [area, ...entradas].find((e) => podeAcessar(papel, e.href));
    return entrada ? [{ ...area, ...entrada }] : [];
  });
}

// gestaoAcessos.js — regras da tela /acessos (só admin): validar o que vem do
// formulário, juntar os logins do Supabase Auth com a tabela "acessos" e
// barrar mudanças que trancariam o app (mexer no próprio papel, tirar o
// último admin). Sem I/O: quem grava é db.js, quem chama é /api/acessos.

import { PAPEIS } from './acessos.js';

/** O que cada papel abre, para o formulário (regras em acessos.js). */
export const DESCRICAO_PAPEIS = {
  admin: 'Tudo, inclusive esta tela de acessos.',
  financeiro: 'B2B, Boletos e Transferências.',
  varejo: 'B2C: cria o rascunho e emite a nota.',
  gerente: 'B2C e a contagem de emissões, só para ver (sem emitir).',
  atacado: 'Peças em rascunhos e o cadastro de clientes franqueados.',
};

/** Mínimo do Supabase Auth (o projeto pode exigir mais; o erro dele volta para a tela). */
export const SENHA_MINIMA = 6;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Corpo do formulário → { dados: { email, papel, senha } } ou { erro }.
 * E-mail sai em minúsculas (a tabela exige). `papel` é obrigatório só se
 * `exigirPapel`; senha vazia vira null (não troca).
 */
export function lerAcesso(corpo, { exigirPapel = true } = {}) {
  const email = String(corpo?.email ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) return { erro: 'Informe um e-mail válido.' };

  const papel = corpo?.papel ? String(corpo.papel) : null;
  if (papel ? !Object.hasOwn(PAPEIS, papel) : exigirPapel) {
    return { erro: `Papel inválido. Use um destes: ${Object.keys(PAPEIS).join(', ')}.` };
  }

  const senha = corpo?.senha ? String(corpo.senha) : null;
  if (senha && senha.length < SENHA_MINIMA) return { erro: `A senha precisa de pelo menos ${SENHA_MINIMA} caracteres.` };

  return { dados: { email, papel, senha } };
}

/**
 * Logins do Supabase Auth + linhas da tabela acessos → uma lista por e-mail,
 * em ordem alfabética. Login sem linha aparece com `papel: null` (entra, mas
 * não vê nada); linha sem login aparece com `temLogin: false`.
 */
export function juntarUsuarios(logins, linhas) {
  const porEmail = new Map();
  for (const u of logins ?? []) {
    const email = u.email?.toLowerCase();
    if (!email) continue;
    porEmail.set(email, { email, papel: null, temLogin: true, ultimoLogin: u.last_sign_in_at ?? null, criadoEm: u.created_at ?? null });
  }
  for (const a of linhas ?? []) {
    const atual = porEmail.get(a.email) ?? { email: a.email, temLogin: false, ultimoLogin: null, criadoEm: a.criado_em ?? null };
    porEmail.set(a.email, { ...atual, papel: a.papel });
  }
  return [...porEmail.values()].sort((a, b) => a.email.localeCompare(b.email));
}

/**
 * Motivo para recusar a troca do papel de `alvo` (de `papelAtual` para
 * `novoPapel`; null = sem acesso) pedida por `quem`, ou null se pode.
 * Trocar só a senha (papel igual) sempre pode.
 */
export function motivoParaBloquear({ alvo, quem, papelAtual, novoPapel, totalAdmins }) {
  if (novoPapel === papelAtual) return null;
  if (alvo === quem) return 'Você não pode mudar nem remover o próprio acesso. Peça a outro admin.';
  if (papelAtual === 'admin' && totalAdmins <= 1) return 'É preciso manter pelo menos um admin.';
  return null;
}

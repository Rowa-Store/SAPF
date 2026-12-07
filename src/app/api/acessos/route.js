// /api/acessos — usuários do SAP e o papel de cada um (tela /acessos). Só admin.
//
//   - GET    lista logins e papéis ({ usuarios, eu }).
//   - POST   dá acesso: { email, papel, senha? }. Sem login, cria um já
//            confirmado com a senha (obrigatória nesse caso).
//   - PUT    troca o papel (promove/rebaixa) e/ou a senha: { email, papel?, senha? }.
//   - DELETE tira o papel: { email, removerLogin? }. Com removerLogin, apaga
//            também o login (a pessoa não entra mais).
//
// Ninguém muda o próprio papel e o último admin não sai (gestaoAcessos.js).
// O middleware já barra quem não é admin; a checagem aqui repete isso porque
// esta rota cria e apaga logins.

import {
  criarLogin,
  excluirLogin,
  gravarAcesso,
  listarAcessos,
  removerAcesso,
  trocarSenhaDoLogin,
} from '@/lib/db';
import { juntarUsuarios, lerAcesso, motivoParaBloquear } from '@/lib/gestaoAcessos';
import { usuarioAtual } from '@/lib/supabase/sessao';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Admin logado e a lista atual, ou a resposta de erro. */
async function contexto() {
  const eu = await usuarioAtual();
  if (eu?.papel !== 'admin') return { resposta: erroJson('Só o admin gerencia acessos.', 403) };
  const r = await listarAcessos();
  if (!r.ok) return { resposta: erroJson(`Não foi possível carregar os acessos: ${r.erro}`, 502) };
  const usuarios = juntarUsuarios(r.logins, r.linhas);
  return { eu, usuarios, totalAdmins: usuarios.filter((u) => u.papel === 'admin').length };
}

async function lerCorpo(request, opcoes) {
  const corpo = await request.json().catch(() => null);
  if (!corpo) return { erro: 'Corpo da requisição inválido: era esperado um JSON.' };
  return { ...lerAcesso(corpo, opcoes), corpo };
}

export async function GET() {
  const ctx = await contexto();
  if (ctx.resposta) return ctx.resposta;
  return Response.json({ usuarios: ctx.usuarios, eu: ctx.eu.email });
}

export async function POST(request) {
  const ctx = await contexto();
  if (ctx.resposta) return ctx.resposta;
  const { dados, erro } = await lerCorpo(request);
  if (erro) return erroJson(erro, 400);

  const existente = ctx.usuarios.find((u) => u.email === dados.email);
  if (existente?.papel) return erroJson('Este e-mail já tem acesso. Use Editar para trocar o papel.', 409);
  if (!existente?.temLogin && !dados.senha) return erroJson('Informe uma senha para criar o login.', 400);

  if (!existente?.temLogin) {
    const r = await criarLogin(dados);
    if (!r.ok) return erroJson(`Não foi possível criar o login: ${r.erro}`, 502);
  } else if (dados.senha) {
    const r = await trocarSenhaDoLogin(dados.email, dados.senha);
    if (!r.ok) return erroJson(`Não foi possível trocar a senha: ${r.erro}`, 502);
  }

  const r = await gravarAcesso(dados.email, dados.papel);
  if (!r.ok) return erroJson(`O login existe, mas o papel não foi gravado: ${r.erro}`, 502);
  return Response.json({ ok: true }, { status: 201 });
}

export async function PUT(request) {
  const ctx = await contexto();
  if (ctx.resposta) return ctx.resposta;
  const { dados, erro } = await lerCorpo(request, { exigirPapel: false });
  if (erro) return erroJson(erro, 400);

  const alvo = ctx.usuarios.find((u) => u.email === dados.email);
  if (!alvo) return erroJson('Usuário não encontrado.', 404);
  const novoPapel = dados.papel ?? alvo.papel;

  const motivo = motivoParaBloquear({
    alvo: alvo.email,
    quem: ctx.eu.email,
    papelAtual: alvo.papel,
    novoPapel,
    totalAdmins: ctx.totalAdmins,
  });
  if (motivo) return erroJson(motivo, 409);

  if (dados.senha) {
    if (!alvo.temLogin) return erroJson('Este e-mail não tem login para trocar a senha.', 400);
    const r = await trocarSenhaDoLogin(alvo.email, dados.senha);
    if (!r.ok) return erroJson(`Não foi possível trocar a senha: ${r.erro}`, 502);
  }
  if (novoPapel !== alvo.papel) {
    const r = await gravarAcesso(alvo.email, novoPapel);
    if (!r.ok) return erroJson(`Não foi possível trocar o papel: ${r.erro}`, 502);
  }
  return Response.json({ ok: true });
}

export async function DELETE(request) {
  const ctx = await contexto();
  if (ctx.resposta) return ctx.resposta;
  const { dados, erro, corpo } = await lerCorpo(request, { exigirPapel: false });
  if (erro) return erroJson(erro, 400);

  const alvo = ctx.usuarios.find((u) => u.email === dados.email);
  if (!alvo) return erroJson('Usuário não encontrado.', 404);
  const removerLogin = corpo.removerLogin === true && alvo.temLogin;

  // Apagar o próprio login também tranca: conta como mudança mesmo sem papel.
  if (alvo.email === ctx.eu.email) return erroJson('Você não pode remover o próprio acesso. Peça a outro admin.', 409);
  const motivo = motivoParaBloquear({
    alvo: alvo.email,
    quem: ctx.eu.email,
    papelAtual: alvo.papel,
    novoPapel: null,
    totalAdmins: ctx.totalAdmins,
  });
  if (motivo) return erroJson(motivo, 409);

  if (alvo.papel) {
    const r = await removerAcesso(alvo.email);
    if (!r.ok) return erroJson(`Não foi possível remover o acesso: ${r.erro}`, 502);
  }
  if (removerLogin) {
    const r = await excluirLogin(alvo.email);
    if (!r.ok) return erroJson(`O papel foi removido, mas o login não foi apagado: ${r.erro}`, 502);
  }
  return Response.json({ ok: true });
}

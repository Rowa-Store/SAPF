-- acessos.sql — papel de cada usuário do SAP (login e acesso às áreas).
-- Rode uma vez no SQL Editor e cadastre o primeiro admin (fim do arquivo).
-- Depois, o admin dá e tira acessos pela tela /acessos do SAP (cria o login,
-- troca o papel, redefine a senha), que grava aqui com a service role.
--
-- Sem a tela, pelo painel:
-- 1. Crie o usuário: Authentication > Users > Add user (e-mail + senha,
--    marque "Auto Confirm User").
-- 2. No Table Editor, tabela "acessos": Insert row com o e-mail (em
--    minúsculas, igual ao do usuário) e o papel.
--
-- Papéis (regras em src/lib/acessos.js):
--   admin       — tudo
--   financeiro  — B2B, Boletos e Transferências
--   varejo      — B2C
--   gerente     — B2C e a contagem de emissões, só para ver (sem emitir)
--   atacado     — Peças em rascunhos e o cadastro de clientes franqueados
-- Quem não está na tabela entra, mas não vê nenhuma área. Trocar o papel ou
-- apagar a linha vale na próxima página que a pessoa abrir.

create table if not exists acessos (
  email text primary key check (email = lower(email)),
  papel text not null check (papel in ('admin', 'financeiro', 'varejo', 'gerente', 'atacado')),
  criado_em timestamptz default now()
);

alter table acessos enable row level security;

-- Cada usuário logado lê só a própria linha (é assim que o app descobre o
-- papel). Ninguém altera com a própria sessão: a tela /acessos grava pelo
-- servidor (service role), só para admin.
drop policy if exists "le o proprio acesso" on acessos;
create policy "le o proprio acesso" on acessos
  for select to authenticated
  using (email = lower(auth.jwt() ->> 'email'));

-- Primeiro admin (troque o e-mail e descomente):
-- insert into acessos (email, papel) values ('voce@rowastore.com.br', 'admin');

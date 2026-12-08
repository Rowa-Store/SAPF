-- acessos-atacado.sql — libera o papel "atacado" na tabela acessos (vê as
-- peças em rascunhos e o cadastro de clientes franqueados — ver
-- src/lib/acessos.js). Rode uma vez no SQL Editor; quem criou a tabela com o
-- acessos.sql atual não precisa.

alter table acessos drop constraint if exists acessos_papel_check;
alter table acessos add constraint acessos_papel_check
  check (papel in ('admin', 'financeiro', 'varejo', 'gerente', 'atacado'));

-- importacoes-produtos.sql — histórico da importação de produtos para
-- franquias (tela B2B → Importação de produtos). Rode no SQL Editor do
-- Supabase. É OPCIONAL: sem a tabela a tela gera as planilhas do mesmo jeito,
-- só não guarda o histórico, não avisa nota repetida em outro lote e não
-- lembra os SKUs já importados. Pode rodar mais de uma vez.

create table if not exists importacoes_produtos (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  criado_por text,
  franquia_cnpj text not null,          -- só dígitos
  franquia_nome text,
  notas text[] not null default '{}',   -- números das NFs ("022.181")
  chaves text[] not null default '{}',  -- chaves de acesso (44 dígitos), quando vieram do XML
  status text not null default 'gerado' check (status in ('gerado', 'importado_olist')),
  importado_em timestamptz,
  markups jsonb,                        -- markup confirmado de cada categoria em cada nota
  resumo jsonb,                         -- planilhas, peças, pendências
  linhas jsonb,                         -- linhas geradas (SKU, pai, tipo, estoque) — base do próximo lote
  relatorio_md text
);

create index if not exists importacoes_produtos_franquia on importacoes_produtos (franquia_cnpj, criado_em desc);
create index if not exists importacoes_produtos_chaves on importacoes_produtos using gin (chaves);

-- Só o servidor (service role) lê e grava.
alter table importacoes_produtos enable row level security;

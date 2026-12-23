-- validacoes-divergencia.sql — "Validar valores" dos pops de divergência da
-- tela do pedido (valor divergente / frete divergente). Rode uma vez no SQL
-- Editor (pode rodar mais de uma vez). Sem a tabela, a tela ainda funciona,
-- mas a validação não é salva e "Validar valores" mostra o erro.
--
-- Uma linha por pedido e tipo. `chave` identifica a divergência validada
-- (a diferença, e no frete também CEP|peso|serviço): se a divergência mudar,
-- a chave não bate e a emissão volta a pedir validação.

create table if not exists validacoes_divergencia (
  shopify_order_id text not null,
  shopify_order_name text,
  tipo text not null check (tipo in ('total', 'frete')),
  chave text not null,
  validado_por text,
  validado_em timestamptz not null default now(),
  primary key (shopify_order_id, tipo)
);

alter table validacoes_divergencia enable row level security;

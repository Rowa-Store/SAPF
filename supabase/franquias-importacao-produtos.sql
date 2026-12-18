-- franquias-importacao-produtos.sql — dados da franquia usados pela
-- importação de produtos (B2B → Importação de produtos). Rode no SQL Editor
-- do Supabase. Pode rodar mais de uma vez. A tela já lê as duas colunas
-- quando existem; sem elas, usa acessórios = 2,0 e GTIN só para a Rowex.

-- Markup dos acessórios (fator, ex. 2.0). O de vestuário é a coluna "markup".
alter table client_exce add column if not exists markup_acessorios numeric;
-- Preencher GTIN/EAN na planilha da Olist com o código de barras do Shopify.
alter table client_exce add column if not exists preencher_gtin boolean not null default false;

-- A Rowex é a única que usa o GTIN hoje.
update client_exce set preencher_gtin = true
 where preencher_gtin = false
   and (apelido ilike '%rowex%' or razao_social ilike '%rowex%');

# Importação de produtos para franquia (NF-e → Olist) no SAP

Tela: **B2B → Importação de produtos** (`/pedidos/importacao-produtos`).
Quem abre: Administração, Financeiro e Atacado.

Transforma as notas de venda da Rowa para uma franquia nas planilhas que a
Olist **da franquia** importa como atualização de produtos. Não grava nada na
Olist nem no Shopify: a saída são arquivos para baixar.

## Como usar (tudo de uma vez)

1. **Notas.** *Pelo cliente* (padrão): escolha a franquia no cadastro de
   *Clientes franqueados* (a tela mostra razão social, IE, endereço,
   contato, markups e transportadora) ou digite o CNPJ, e se quiser o
   período. As notas de saída que a matriz já emitiu para ele no Tiny vêm
   sozinhas; ficam marcadas as autorizadas que ainda não entraram em lote
   importado na Olist (dá para mudar em "mudar"). Ou *Enviar arquivos*: XMLs
   (de preferência) ou PDFs das DANFEs, todos da mesma franquia.
2. **Opcional:** markup de vestuário e de acessórios (em branco = o do
   cadastro, ou 2,2 / 2,0; aceita 2,2 ou 54,54%), nome nos arquivos, a
   **exportação de produtos** da conta Olist da franquia (de hoje) e o GTIN
   (marcado sozinho para a Rowex).
3. **Gerar planilhas.** Lê as notas, consulta o Shopify, monta, gera e baixa:
   - `produtos_<FRANQUIA>_NF<números>_olist_vestuario.xls` e/ou `_olist_acessorios.xls`;
   - `inventario_<FRANQUIA>_NF<números>.xls`, quando há SKUs que já existem na conta;
   - `relatorio_<FRANQUIA>_NF<números>.md`.

O que antes era revisão é decidido sozinho e aparece em "Decidido
automaticamente" e no relatório: preço fora do markup → vale o do Shopify;
notas que parecem a mesma venda → seguem as duas (desmarque uma e gere de
novo se for a mesma); SKU que a conta já tem com outro espaço → usa o da
conta; Shopify fora do ar → preço pelo markup; sem exportação → usa os lotes
já importados da franquia (sem o estoque atual). Só para quando uma nota não
pôde ser lida, a soma não bate, o destinatário é misto, ou a Olist recusaria
(pai com duas variações iguais).

## Na Olist da franquia

- Ferramentas → Importação de produtos, **como atualização**, **uma planilha
  por vez**.
- Na pré-visualização: tudo em "atualizados" ou "novos", nada em "com erros".
  A Olist mostra um erro de cada vez.
- Depois, a planilha de inventário em Estoque → Inventário → Importar por
  planilha.
- **Nunca apague produtos para recadastrar.**
- Volte à tela e clique **"Marquei como importado na Olist"**: o próximo lote
  dessa franquia passa a saber o que a conta já tem.

## Para quem mantém

- Lógica: `src/lib/franquias-olist/`. É um porte fiel dos scripts em
  `scripts/`, que continuam sendo a especificação. O que é novo está marcado
  `[MELHORIA]` em `montarLote.js`.
- Testes: `npm test`. Para conferir uma planilha já gerada (pela skill ou
  pela tela) contra a montagem atual: `node scripts/conferir-planilha.mjs <arquivo.xls>`. Paridade com o Python:
  `PYTHON=<venv com xlrd e xlwt>/bin/python node scripts/paridade-python.mjs [xmls…]`
  (sem argumentos, usa os XMLs sintéticos de `exemplos/`).
- Palavras de categoria: `CATEGORIAS_PADRAO` em `categoria.js`. Correções de
  SKU (prefixos com espaço real, descrição por SKU, preço manual):
  `AJUSTES_PADRAO` em `montarLote.js`.
- Histórico (opcional): rode `supabase/importacoes-produtos.sql` no Supabase.
  Sem a tabela, a tela gera os arquivos do mesmo jeito.
- O markup de vestuário pré-preenchido vem do `markup` da franquia em
  `client_exce`; o de acessórios é 2,0 (ou a coluna `markup_acessorios`, se
  ela for criada). O GTIN vem marcado quando o nome tem "Rowex" (ou a coluna
  `preencher_gtin`).

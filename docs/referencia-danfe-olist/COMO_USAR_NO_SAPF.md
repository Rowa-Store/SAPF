# Importação de produtos para franquia (NF-e → Olist) no SAP

Tela: **B2B → Importação de produtos** (`/pedidos/importacao-produtos`).
Quem abre: Administração, Financeiro e Atacado.

Transforma as notas de venda da Rowa para uma franquia nas planilhas que a
Olist **da franquia** importa como atualização de produtos. Não grava nada na
Olist nem no Shopify: a saída são arquivos para baixar.

## Passo a passo

1. **Notas.** Duas formas:
   - **Pelo cliente** (padrão): escolha a franquia no cadastro de *Clientes
     franqueados* (a tela mostra razão social, IE, endereço, contato, markups
     e transportadora) ou digite o CNPJ, e opcionalmente o período. O SAP
     lista as notas de saída que a matriz já emitiu para ele no Tiny e baixa
     o XML das marcadas. Vêm marcadas as autorizadas que ainda não entraram
     em lote marcado como importado na Olist; cancelada/rejeitada não entra.
   - **Enviar arquivos**: os XMLs das NF-e (de preferência) ou os PDFs das
     DANFEs, todos da mesma franquia.

   Nos dois casos: O sistema confere se a soma dos itens bate com o
   total dos produtos (se não bater, falta item: envie o XML), identifica a
   franquia pelo CNPJ do destinatário (cadastro em *Clientes franqueados*) e
   avisa sobre CFOP diferente de 5102/6102, pagamento "90 – sem pagamento"
   (bonificação?) e nota que já entrou em outro lote. Dá para tirar uma nota
   do lote. Marque "Preencher GTIN" só para a Rowex.
2. **Categorias.** Cada modelo vai inteiro para vestuário ou acessórios, pelo
   nome (não pelo NCM). Confira os modelos que caíram pelo NCM ou pelo padrão
   e troque a categoria se precisar. Cada categoria sai numa planilha.
3. **Markup.** Confirme o markup de cada categoria em **cada nota** (aceita
   2,2 ou 54,54%). É ele que confere o faturamento: nunca é deduzido do valor
   da nota. Sem o "Confirmo" de todas as notas, nada segue.
4. **O que a conta já tem.** Se a conta Olist da franquia já tem produtos,
   envie a **exportação de produtos** dela (de hoje). Sem isso dá pai
   duplicado ou "Variações iguais para o mesmo pai". Sem a exportação, dá para
   usar os lotes anteriores já marcados como importados (mas aí sem o estoque
   atual).
5. **Shopify.** Consulta preço e código de barras. O Shopify também decide a
   forma certa do SKU (com ou sem espaço). Se falhar, dá para seguir com o
   preço calculado pelo markup, e tudo vai para revisão.
6. **Revisão.** Precisa de decisão antes de gerar:
   - **preços que não bateram com o markup** (mostra o markup e o desconto
     reais): corrija o markup da nota no passo 3, tire a nota ou confirme;
   - **notas que parecem a mesma venda**: tire uma ou confirme que são vendas
     diferentes (senão o estoque entra em dobro);
   - **pai com duas variações iguais**: bloqueia; ajuste a descrição.
   Também mostra: SKUs que a conta já tem com outro espaço (botão "Usar o SKU
   da conta"), brindes que distorcem o custo médio (dá para tirar do custo),
   SKUs sem preço no Shopify e de onde veio o preço, produto em liquidação,
   SKUs corrigidos, NCM divergente (para o fiscal: o sistema mantém o NCM da
   nota) e o SKU do pai de cada modelo.
7. **Gerar.** Baixe:
   - `produtos_<FRANQUIA>_NF<números>_olist_vestuario.xls` e/ou `_olist_acessorios.xls`
     (ex.: `produtos_JUNDIAI_NF024511-024619_olist_vestuario.xls`);
   - `inventario_<FRANQUIA>_NF<números>.xls`, quando há SKUs que já existem na
     conta (a importação de produtos não muda o estoque deles);
   - `relatorio_<FRANQUIA>_NF<números>.md`.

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

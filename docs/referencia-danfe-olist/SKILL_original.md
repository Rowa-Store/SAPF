---
name: "danfe-olist-franquias"
description: Converte DANFEs (PDF) ou XMLs de NF-e de venda da Rowa para franquias nas planilhas de importação de produtos da Olist/Tiny ERP (.xls, 64 colunas, pai V + variações S), separando vestuário e acessórios em planilhas distintas, com preço de venda do Shopify da Rowa, custo da nota, estoque, NCM e origem. Use SEMPRE que o usuário enviar uma DANFE, nota fiscal, NF-e ou XML de venda para franquia, ou pedir para cadastrar, importar ou atualizar produtos de uma franquia na Olist ou no Tiny, mesmo que não diga "planilha" nem "skill". Também use para refazer ou corrigir uma planilha de importação já gerada.
---

# DANFE → planilha de importação Olist (franquias Rowa)

Transforma as notas de venda da Rowa para uma franquia nas planilhas que a Olist da franquia importa como atualização de produtos. Os itens são separados em duas categorias, **vestuário** e **acessórios**. Quando o lote tem as duas, saem **duas planilhas de cadastro distintas**, uma por categoria, mesmo que estejam misturadas na mesma nota. O trabalho pesado está nos scripts. O papel de Claude é colher os parâmetros, consultar o Shopify e revisar o resultado com o usuário.

## Antes de tudo: contexto e parâmetros

1. Leia o arquivo de contexto do projeto (`/mnt/project/contexto_importacao_olist_franquias*.md`, se existir). Ele tem a tabela de franquias já processadas, as pendências e armadilhas conhecidas. As regras dele prevalecem sobre esta skill se houver conflito.
2. Extraia as notas (passo 1 abaixo) e rode a pré-visualização de categorias (passo 1b) antes de perguntar os descontos. Assim a pergunta já sai com o que existe em cada nota.
3. **Pergunte ao usuário, numa mensagem só, antes de montar qualquer planilha:**
   - qual é a franquia;
   - o **desconto de cada categoria em cada nota**. Ex.: "NF 022.181: vestuário 54,54%; NF 022.081: acessórios 50%", ou, se a nota for mista, "vestuário 54,54% e acessórios 50%". O desconto muda por franquia e às vezes por categoria. Mesmo que a tabela do contexto tenha um desconto para a franquia, confirme para a nota nova. Nunca deduza o desconto pelos valores da nota, porque é justamente o desconto informado que serve para pegar erro de faturamento;
   - a categoria dos modelos que a pré-visualização não reconheceu, se houver;
   - se a conta Olist da franquia já tem produtos. Se tiver, peça a **exportação de produtos da Olist** (.xls). Sem ela, ainda dá para usar como `--existentes` as planilhas já importadas antes para essa franquia. Ela é o que evita criar pai duplicado e o erro "Variações iguais para o mesmo pai".
4. Prefira o **XML** da nota ao PDF, porque o PDF quebra SKUs longos em duas linhas. Se só houver PDF, siga, que o script trata a quebra. Mas avise se o relatório mostrar avisos de leitura.

## Fluxo

Trabalhe em `/home/claude/work`. Os scripts estão em `scripts/` dentro desta skill. Dependências: `pip install xlrd xlwt pdfplumber --break-system-packages`.

### 1. Extrair cada nota

```bash
python scripts/extrair_nfe.py /mnt/user-data/uploads/NF022181.pdf -o nf022181.json
```

O script imprime número de itens, soma e total da nota, além de avisos. **Se a soma dos itens não bater com o "valor total dos produtos", pare** e mostre ao usuário: algum item não foi lido. No PDF, peça o XML. Abra o JSON e confira por amostragem SKU, descrição e quantidade de 3 ou 4 itens, sobretudo os com `continuacao_sku`.

### 1b. Pré-visualizar as categorias

```bash
python scripts/classificar_lote.py nf022181.json nf022081.json
```

O script mostra, por nota, quantos modelos, peças e R$ são de vestuário e de acessórios. Também lista os modelos que não reconheceu.

A categoria é decidida pelo **nome do modelo**, porque o NCM não é confiável aqui: a Faixa de Cabelo e a Bolsa Daily saíram com `6206.40.00`, igual às roupas. A ordem é esta:

1. a 1ª palavra do modelo (bolsa, meia, garrafa, boné... → acessórios; legging, top, jaqueta, short... → vestuário);
2. se não reconhecer, qualquer palavra do nome;
3. se ainda não reconhecer, o prefixo do NCM;
4. senão, vai para vestuário e para a revisão.

As listas ficam em `references/categorias.json`. Quando o usuário confirmar a categoria de um modelo novo que vai se repetir, acrescente a palavra ali. Para um caso pontual, use `--categoria "Nome do Modelo=acessorios"`, que aceita nome do modelo, SKU do filho ou SKU do pai.

### 2. Consultar o Shopify da Rowa

```bash
python scripts/shopify_skus.py nf022181.json nf022081.json -o consultas.json
```

Para cada filtro em `consultas.json`, chame a ferramenta de GraphQL do Shopify (somente leitura) com:

```graphql
query PrecosPorSku($q: String!) {
  productVariants(first: 250, query: $q) {
    nodes { sku price barcode product { title } }
    pageInfo { hasNextPage endCursor }
  }
}
```

passando `{"q": <filtro>}`. Grave o resultado em `shopify.tsv`, uma linha por variante: `sku<TAB>preco<TAB>barcode`. Copie o SKU **exatamente** como o Shopify devolveu, com espaços internos se houver, porque é ele que decide a forma correta do código. Os filtros incluem formas erradas de propósito. Só as certas voltam, e isso é o esperado.

Se o Shopify não estiver conectado, siga sem `--shopify`. Os preços sairão calculados pelo desconto e todos irão para revisão. Avise o usuário.

### 3. Montar a planilha

```bash
python scripts/montar_planilha.py \
  --nota nf022181.json=54.54 \
  --nota "nf022300.json=vestuario:54.54,acessorios:50" \
  --shopify shopify.tsv \
  --existentes export_olist_franquia.xls \
  --saida /mnt/user-data/outputs/produtos_<FRANQUIA>_NF<numeros>_olist.xls \
  --relatorio /mnt/user-data/outputs/relatorio_<FRANQUIA>_NF<numeros>.md
```

O desconto da nota tem duas formas:

- `=54.54`: um desconto só, que vale para todos os itens da nota;
- `=vestuario:54.54,acessorios:50`: um desconto por categoria.

Se a nota tiver itens de uma categoria sem desconto informado, o script para e diz qual item é. Pergunte o desconto ao usuário, não invente.

**Saída:** o `--saida` é o nome base. O script grava `<base>_vestuario.xls` e `<base>_acessorios.xls`, só as categorias que existirem no lote. O relatório é um só e cobre as duas.

Use `--gtin` só se o usuário pedir o código de barras preenchido.

O script faz o seguinte:

- **SKU:** junta os pedaços quebrados da DANFE e escolhe a forma que existe no Shopify. Sem Shopify, junta os pedaços sem espaço. A família `4FSS23TFSHM376` (Bermuda Bicolor) mantém o espaço real. Para acrescentar outra família assim, edite `PREFIXOS_COM_ESPACO`.
- **Descrição:** separa `Modelo - Cor - Tamanho` e remove a cor repetida.
- **Categoria:** cada modelo vai inteiro para uma categoria, pai e todas as variações juntos. Se as variações caírem em categorias diferentes, vale a maioria e o caso vai para a revisão. O desconto usado na conferência de preço é o da categoria do item.
- **Agrupamento por modelo:** nomes com as mesmas palavras, ignorando ordem e "de/da/do", viram um pai só (ex.: "Top Heart Assimetrico" e "Top Assimetrico Heart").
- **SKU do pai:**
  - pai que já existe na conta (via `--existentes`, pelo SKU do filho ou pelo nome do modelo);
  - senão, o prefixo comum dos filhos (modelo com um filho só perde o tamanho do fim);
  - se dois modelos têm o mesmo prefixo, prefixo + primeira palavra (`1824ZPY-BLUSA`);
  - se o prefixo for curto ou contiver o de outro modelo, o nome em maiúsculas (`MEIA-CANELADA-ROWA`).
- **Produto simples:** item único sem tamanho e sem pai na conta entra como `S` sem pai.
- **Custo e estoque:** o custo é o valor unitário da NF, com média ponderada se o SKU estiver em mais de uma nota. O estoque é a soma das quantidades, e o pai fica sem estoque.
- **Preço e NCM:** o preço é o do Shopify. Cada nota é conferida com `custo ÷ (1 − desconto)`, com folga de R$ 1 ou 1%. O NCM vem no formato `6206.40.00` e a origem é o 1º dígito do CST.
- **Conflitos:** SKU que já existe na conta com espaço errado é retirado da planilha e listado no relatório para ajuste manual.
- **Notas repetidas:** notas com os mesmos itens, quantidades e valores (ex.: Rowex 022.006 x 022.090) são sinalizadas.

### 4. Revisar e entregar

Leia o relatório e resuma para o usuário, em prosa curta:

- notas, totais e se conferem;
- as planilhas geradas, uma por categoria, com linhas, peças e custo de cada;
- modelos com categoria definida pelo NCM ou pelo padrão;
- **preços que não bateram com o desconto** (com o desconto real calculado);
- SKUs não achados no Shopify;
- SKUs tirados por conflito, com a tabela de ajuste manual;
- notas que parecem duplicadas;
- NCMs divergentes.

Divergência de preço ou nota duplicada exige resposta do usuário. Pergunte se segue assim, se corrige o desconto ou se tira a nota, e rode de novo conforme a resposta. Não "conserte" o desconto por conta própria.

Entregue as planilhas e o relatório com `present_files`. Lembre em uma linha:

- importar em Ferramentas → Importação de produtos, **como atualização**, cada planilha numa importação separada;
- conferir a pré-visualização: todos os itens em "atualizados" ou "novos", nenhum "com erros";
- **nunca apagar produtos para recadastrar**.

Se a franquia for nova, ou houver pendência nova, ofereça a atualização do arquivo de contexto: linha na tabela de franquias com CNPJ, desconto confirmado, NFs e nome da planilha.

## Quando algo der errado

- **PDF sem itens ou com soma diferente:** o layout da DANFE pode ser diferente do esperado, porque o cabeçalho precisa ter as colunas CÓDIGO, DESCRIÇÃO e NCM. Peça o XML. Se não houver, extraia o texto com `pdfplumber` e monte o JSON à mão no mesmo formato do `extrair_nfe.py`.
- **Erro "Variações iguais para o mesmo pai" na pré-visualização:** é SKU antigo com espaço. Rode de novo com `--existentes` apontando para a exportação atual da conta. A Olist mostra um erro de cada vez, então procure os parecidos.
- **Item na categoria errada:** use `--categoria "Modelo=acessorios"` e rode de novo. Se for um tipo de produto que vai voltar, acrescente a palavra em `references/categorias.json`.
- **Pai errado na Olist:** quase sempre falta o `--existentes`. Sem ele, o script não sabe o pai que a conta já usa.

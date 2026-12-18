# SAP — Shopify para Tiny (Olist)

Sistema que lê pedidos de atacado e de franquia no Shopify, monta a nota
fiscal e cria o **rascunho** dentro do Tiny. A conferência e a emissão
continuam manuais, no próprio Tiny — este sistema só emite quando a trava
`PERMITIR_EMISSAO` está ligada, e nenhuma tela hoje chama isso automaticamente.

Cobre dois dos três processos fiscais de hoje: atacado/franquia e
transferência entre lojas (tela `/transferencias`, ver seção própria abaixo).
Notas de devolução ficam para depois.

A integração com o Shopify já é real (Admin GraphQL API), não simulada.

---

| Operação | Endpoint do Tiny | Risco |
|---|---|---|
| Consultar nota / conferir emissão | `nota.fiscal.obter.php` | Nenhum, só lê |
| Criar ou "editar" rascunho | `nota.fiscal.incluir.xml.php` | **Cria uma nota real na conta de produção** |
| Emitir nota | `nota.fiscal.emitir.php` | Irreversível — dá valor fiscal à nota |

### Travas de segurança

São duas, independentes:

1. **Confirmação na tela.** Criar o rascunho exige marcar `confirmacaoTeste`
   na tela do rascunho. Sem ela, o endpoint (`POST /api/pedidos/[id]/rascunho`)
   recusa a requisição.
2. **`PERMITIR_EMISSAO=false`.** Trava só a emissão fiscal
   (`POST /api/pedidos/[id]/emitir`). A checagem é feita duas vezes — na rota
   e de novo dentro de `emitirNota` em `src/lib/integrations/tiny.js` — para
   que a trava valha mesmo se a função for chamada de outro lugar no futuro.
   Liga/desliga pela tela de atacado (`/pedidos`), que lê e grava essa flag no Supabase
   (não no `.env`, porque precisa ter efeito imediato).

Rascunho de pedido de atacado não é editado depois de enviado ao Tiny:
cliente e itens se ajustam antes, na conferência (`/pedidos/[id]/rascunho`).
Nas transferências, a API 2.0 do Tiny não tem endpoint para alterar nem
excluir uma nota — por isso "editar" um rascunho
(`PUT /api/transferencias/[id]/rascunho`) na prática cria um rascunho novo com
os dados corrigidos; o antigo precisa ser cancelado/excluído manualmente
dentro do Tiny. O id da nota antiga fica registrado (`tiny_notas_substituidas`)
para a tela deixar isso explícito.

---

## Pré-requisitos

- Node.js 18.17 ou superior
- Uma conta no Supabase (plano gratuito serve)
- Token da Admin API do Shopify e token da API 2.0 do Tiny
- Conta no Vercel para publicar (opcional)

---

## Variáveis de ambiente

Copie `.env.example` para `.env.local` (uso local) e configure as mesmas
variáveis no painel do Vercel para publicar. Nenhuma credencial deve ser
commitada no repositório.

| Variável | Descrição |
|---|---|
| `SHOPIFY_STORE_DOMAIN` | Domínio `.myshopify.com` da loja |
| `SHOPIFY_API_TOKEN` | Token da Admin API (leitura de pedidos e escopos `read_inventory_transfers`, `read_locations`, `read_inventory`, `read_products` para as transferências) |
| `SHOPIFY_API_VERSION` | Versão da Admin API, ex.: `2025-07` |
| `TINY_API_TOKEN` | Token em Configurações > Geral > Tokens no Tiny (conta da matriz — pedidos de atacado) |
| `TINY_API_TOKEN_<LOJA>` | Token da conta do Tiny de cada loja, com o nome do local no Shopify no nome da variável (sem acento, maiúsculas, espaços e pontuação viram `_` — ex.: `TINY_API_TOKEN_ROWA_CENTRO_DE_DISTRIBUICAO_1`). Usado nas transferências — ver abaixo. Os CDs (Rowa Centro de Distribuição 1, 2 e [PRÉ-VENDA]) não têm variável própria: usam `TINY_API_TOKEN`. |
| `TINY_API_BASE` | `https://api.tiny.com.br/api2` |
| `SINTEGRAPI_API_KEY` | Chave do SintegrAPI (dashboard). Usada para buscar a IE do cliente de atacado pelo CNPJ quando ela ainda não está em `clientes_ie` — ver abaixo. |
| `SUPABASE_URL` | Project Settings > API > Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings > API > `service_role`. Nunca exponha no navegador. |
| `SUPABASE_ANON_KEY` | Project Settings > API > `anon` `public`. Usada no login (Supabase Auth). **Obrigatória**: sem ela o app não abre — ver "Login e acessos". |
| `PERMITIR_EMISSAO` | Valor inicial da trava, só usado se a linha `permitir_emissao` ainda não existir no Supabase. Não mude sem alinhar com o time fiscal. |

O sistema roda sem Supabase configurado, mas sem histórico, sem trava contra
nota duplicada e sem a lista de CNPJs de franquia (todo CNPJ com pedido vira
"atacado" nesse caso). A tela Sys Info (`/sysinfo`, que consulta `/api/saude`) avisa quando algum
serviço não está configurado ou fora do ar.

### Login e acessos

Todo o app (páginas e APIs) pede login — e-mail e senha do Supabase Auth.
O `src/middleware.js` barra quem não está logado (vai para `/login`; API
responde 401) e quem não tem acesso à área (volta para a tela inicial; API
responde 403). Menu e tela inicial mostram só as áreas do papel.

| Papel | Áreas |
|---|---|
| `admin` | Tudo |
| `financeiro` | B2B (com transportadoras e clientes), Boletos, Transferências, Peças |
| `varejo` | B2C |
| `gerente` | B2C e a contagem de emissões, só para ver |
| `atacado` | Peças e, do B2B, só o cadastro de clientes franqueados |

As regras (inclusive quais APIs cada papel chama) ficam em
`src/lib/acessos.js`; o papel de cada e-mail fica na tabela `acessos`.
Uma vez só, rode `supabase/acessos.sql` no SQL Editor (cria a tabela);
quem criou a tabela antes dos papéis `gerente` e `atacado` roda também
`supabase/acessos-gerente.sql` e `supabase/acessos-atacado.sql`.
Para dar acesso a alguém: crie o usuário em **Authentication > Users > Add
user** (marque "Auto Confirm User") e, no **Table Editor**, insira uma linha
em `acessos` com o e-mail (em minúsculas) e o papel. Quem não está na
tabela entra, mas não vê nenhuma área; trocar o papel ou apagar a linha vale
na próxima página que a pessoa abrir. Em **Authentication > Sign In
/ Providers**, desligue "Allow new users to sign up" — usuário só entra se
foi criado no painel.

### Criando as tabelas no Supabase

No painel do Supabase: **SQL Editor > New query**, cole o conteúdo de
`supabase/schema.sql` e clique em **Run**. São nove tabelas:
`notas_processadas`, `itens_pendentes`, `configuracoes`, `cnpjs_franquia`,
`lojas_fiscais`, `transportadoras`, `clientes_transportadora`, `clientes_ie`
e `boletos` (mais `boletos_pdfs` e `boletos_caixa`).
Quem já tinha rodado o schema antes das transportadoras existirem roda só
`supabase/transportadoras.sql`; antes de `clientes_ie`, roda
`supabase/clientes-ie.sql`.

`clientes_ie` guarda a inscrição estadual (IE) de cada cliente de atacado pelo
CNPJ. O preview do pedido procura a IE ali; se não acha, consulta o
SintegrAPI na UF do cliente (gasta crédito), usa a IE na nota e grava na
tabela, para o próximo pedido do mesmo cliente não consultar de novo. Uma IE
errada na tabela é corrigida direto no SQL Editor.

`cnpjs_franquia` não vem com dados — é cadastro sensível de cliente, então
fica de fora do controle de versão de propósito. Cadastre direto no SQL
Editor:

```sql
insert into cnpjs_franquia (cnpj, apelido) values ('00000000000000', 'Nome da franquia');
```

A coluna `markup` define o markup da franquia na nota (valor do item = preço
do Shopify ÷ markup). Vazia, vale o padrão de franquia (2,2). A tela do
rascunho já abre com esse markup, e ele ainda pode ser trocado nota a nota:

```sql
update cnpjs_franquia set markup = 2.6 where cnpj = '00000000000000';
```

---

## Transportadoras do atacado

Por padrão a nota de atacado/franquia sai pelos Correios (Sedex Contrato AG —
`TRANSPORTE_PADRAO` em `src/lib/fiscal/transporte.js`). A tela
`/pedidos/transportadoras` (link "Transportadoras" na tela de atacado)
cadastra outras transportadoras e anexa clientes a elas pelo CNPJ:

- **Cadastro / editar:** nome (razão social), CNPJ, IE (opcional, para
  isenta), forma de frete (rótulo inteiro do serviço, como na Olist; vazio
  não vai na nota), endereço, cidade (escrita como na tabela de cidades do
  Tiny), UF e "ativa". A transportadora **não precisa existir no Tiny**: o
  sistema não procura nem cadastra nada lá, os dados daqui vão direto na nota.
  Por isso nome, CNPJ, endereço, cidade e UF são obrigatórios. Se um dia
  houver no Tiny uma transportadora com o mesmo nome, o Tiny usa os dados do
  cadastro dele no lugar dos nossos.
- **Ver clientes:** janela com os CNPJs anexados; dá para remover um anexo ali.
- **Anexar cliente:** só o CNPJ (validado com dígito verificador) e um nome
  opcional, para referência. O CNPJ é chave única: cada cliente tem uma
  transportadora só. Se ele já estiver em outra, a janela avisa qual e oferece
  "Mover para esta".
- **Na nota:** o preview do pedido (`/api/pedidos/[id]/preview`) procura o
  CNPJ do cliente em `clientes_transportadora`. Achou uma transportadora
  ativa, o bloco de transporte vira `forma_envio: 'T'`, `forma_frete` dela e
  `transportador` com nome, tipo de pessoa, CNPJ, IE (se houver), endereço,
  cidade e UF. Sem anexo, transportadora inativa ou falha no Supabase, fica com os
  Correios (os dois últimos com alerta na tela). A tela do rascunho mostra a
  transportadora que vai na nota. Rascunhos já enviados ao Tiny não mudam.

---

## Cadastro de produtos na Olist

Tela `/olist` (aba **Olist** do menu), na conta da matriz (`TINY_API_TOKEN`).
Na Olist, cada cor é um **produto pai sem código** ("Calça Cool - Azul
Marinho") e os tamanhos são as **variações**, com o SKU. No Shopify é igual:
um produto por cor, uma variante por tamanho.

1. Busca por SKU de qualquer tamanho (ou pelo nome): vem o produto do Shopify
   com todos os tamanhos. Marcando **família**, vêm também as outras cores do
   mesmo modelo — produtos com o mesmo nome antes do " - Cor".
2. O pai é achado na Olist pelo nome igual ao título do Shopify (entre os
   ativos) ou pelo pai de uma variação com o SKU. A tela mostra, lado a lado,
   o pai (nome, NCM, peso) e cada variação (preço), com as diferenças
   destacadas. SKU que não está no pai aparece como "não está na Olist"; se
   ele existir em outro produto, fica bloqueado.
3. **Trazer do Shopify** grava os SKUs marcados: altera o pai (nome, NCM,
   peso e o preço das variações marcadas; as outras variações vão com o id e
   o preço de hoje, para não serem apagadas nem duplicadas) e inclui as
   variações que faltam. Sem pai na Olist, cadastra o pai sem código com as
   variações marcadas. Os produtos vão numa fila, um por requisição: se o
   Tiny recusar por limite de chamadas por minuto, a tela espera 60 s e tenta
   o mesmo produto de novo (até 5 vezes).

O NCM não vem do Shopify: sai das palavras do nome e do tipo de produto,
pelas regras em `src/lib/fiscal/ncm.js` (com a tabela de NCMs da Rowa).
Produto que nenhuma regra reconhece vai sem NCM e não mexe no da Olist.
A aba **Corrigir NCM** (`/olist/ncm`) aplica as mesmas regras, pelo nome na
Olist, em todos os produtos já cadastrados (simples, pais e variações),
gravando só onde o NCM estiver diferente.
O GTIN aparece do lado do Shopify só para consulta e vai sempre vazio para a
Olist. Produto incluído entra com origem 0 (nacional).

### Conferência do cadastro antes de cada nota

Antes de incluir qualquer rascunho (atacado, franquia e transferência, na
conta do Tiny da nota), o sistema confere o cadastro do produto de cada item
(`src/lib/olist/cadastroDosItens.js`): GTIN tem que estar vazio, e o NCM tem
que ser o da regra pelo nome. O que estiver errado é corrigido no cadastro e
a nota segue, que é o que a aba Limpar GTIN fazia em lote. O que não dá para
corrigir (Olist recusou, código sem cadastro, produto sem NCM e sem regra)
**não bloqueia** o rascunho nem a emissão: aparece como `erro gtin` /
`erro ncm` na linha do item na tela, com o motivo ao passar o mouse.
Código de produto pai fica de fora (a troca pela variação cuida dele). No
limite de chamadas do Tiny, espera e repete por até 2 minutos; o que faltar
fica como "não conferido" na mensagem.

Tudo é lido na hora do Shopify e do Tiny — nada fica guardado no Supabase.

---

## Como publicar no Vercel

1. Suba o repositório para o GitHub.
2. No Vercel: **Add New > Project**, escolha o repositório. O framework é
   detectado como Next.js sozinho.
3. Em **Environment Variables**, cadastre todas as variáveis da seção acima
   com os valores reais, para os ambientes Production e Preview.
4. **Deploy**. A cada push na branch principal o Vercel republica.

Se algo falhar depois do deploy, abra `/api/saude` na URL publicada: a
resposta diz qual serviço está com problema e por quê.

---

## Boletos

A tela `/boletos` lista os pedidos cuja forma de pagamento (metafield
`custom.metodo_pagamento`, ou o atributo do pedido com essa chave) é boleto —
o mesmo de-para de `src/lib/fiscal/pagamento.js` usado na nota. A navegação é
a da tela de atacado: um dia por vez (abre em hoje) e, com busca (nº do
pedido, cliente, nº da NF ou CNPJ), páginas de 50 pedidos do Shopify — o
filtro de boleto é aplicado depois, então uma página pode vir com menos linhas.

- **Nº da NF:** o da nota emitida (`notas_processadas.numero_nf`). Nota com
  rascunho e ainda sem nº é conferida no Tiny ao carregar a lista, e o nº é
  gravado se ela já foi emitida. Clicando, vira um campo editável. O nº salvo fica em `boletos.numero_nf` e vale sobre
  o do Tiny; salvar vazio (ou igual ao do Tiny) volta a seguir o Tiny. Com
  rascunho no Tiny, a linha tem o botão do DANFE (prévia antes de emitir).
- **Status:** "Pendente" (padrão) ou "Emitido", marcado à mão — passar o mouse
  na marca abre a lista com o atual marcado. Grava em `boletos.emitido`.

Quem já tinha rodado o schema antes desta tela roda `supabase/boletos.sql`.

### Boletos da CAIXA (automático)

Os boletos são registrados na CAIXA (e-Cobrança, beneficiário `CAIXA_CEDENTE`)
com o nosso número `14` + NF em 13 dígitos + parcela em 2 dígitos (ex.: NF
24515, parcela 1 → `14000000002451501`) — ver `src/lib/caixa/nossoNumero.js`.
O link de impressão da CAIXA
(`boletoonline.caixa.gov.br/ecobranca/SIGCB/imprimir/<cedente>/<nosso número>`)
abre **sem login**: devolve o PDF, ou o texto `BOLETO NAO ENCONTRADO`.

**A CAIXA recusa esse link vindo do servidor (HTTP 403 na Vercel) e não libera
CORS**, então quem baixa é o Chrome de quem usa a tela, pela extensão
`extensao-caixa/` ("SAPF — Boletos CAIXA"). Ela só acessa o link de impressão
do e-Cobrança e só roda nas páginas `/boletos` do SAPF. Instalação (uma vez por
computador): baixar `/extensao-caixa.zip` (link na própria tela), descompactar,
`chrome://extensions` → Modo do desenvolvedor → Carregar sem compactação.
Mudou algo em `extensao-caixa/`? Rode `npm run extensao` para refazer o zip em
`public/` e suba a versão no `manifest.json`.

O botão **Consultar boletos** (`src/features/boletos/extensaoCaixa.js` e
`sincronizarCaixa` em `useBoletos.js`) tenta, para cada NF da lista, as
parcelas 1, 2, 3… (para depois de duas seguidas sem boleto; o nº de parcelas
não é fixo), uma consulta por vez. Cada PDF achado sobe para
`POST /api/boletos/caixa`, que confere que o PDF é daquele nosso número (pela
linha digitável), lê valor e vencimento (`src/lib/caixa/boletoPdf.js`), guarda a
cópia no bucket `boletos` (`caixa/<nosso número>.pdf`) e grava o título em
`boletos_caixa`. Parcela já gravada não é consultada de novo.

- **Coluna Boleto:** um botão por título ("Parcela 1 · 25/11 · R$ …"), que abre
  o PDF numa aba nova. O envio manual de PDF continua lá.
- **Coluna Status:** além da marca manual, "CAIXA: …", calculado em
  `src/lib/caixa/statusTitulos.js` — Pendente (nenhum título), Parcial (menos
  títulos que as parcelas da nota; só para nota com parcelas, como franquia),
  Divergente (soma ≠ total do pedido além de R$ 0,05, ou dois títulos com o
  mesmo vencimento; o tooltip mostra o motivo e a diferença), Emitido,
  Liquidado. Marcado como emitido sem nenhum título na CAIXA aparece um alerta.

**Consultar boletos do mês** (`consultarMes`) faz o mesmo para todos os
pedidos do mês do dia na tela (até hoje), carregando a lista dia a dia.

O que o link **não** dá: a situação do título (pago, baixado) e títulos fora do
padrão. Nunca guardar usuário/senha do e-Cobrança nem automatizar o login.

Quem já tinha rodado o schema antes disto roda `supabase/boletos-caixa.sql` e
configura `CAIXA_CEDENTE` (ver `.env.example`). Testes: `npm test`.

---

## Transferências entre lojas

A tela `/transferencias` lista as transferências de estoque do Shopify
(`inventoryTransfers`, lidas com o mesmo token dos pedidos) e, para
cada uma, cria o rascunho da nota no Tiny e emite — com as mesmas travas dos
pedidos (confirmação na tela e `permitir_emissao`). O registro fica em
`notas_processadas`, com o gid da transferência e `classificacao =
'transferencia'`.

- **Destinatário:** o Shopify não guarda CNPJ/IE de local. Cada loja precisa
  estar em `lojas_fiscais` (id do local no Shopify, razão social, CNPJ, IE e
  endereço com bairro) — sem a loja de destino cadastrada, o rascunho é
  recusado. Cadastre direto no SQL Editor, como `cnpjs_franquia`.
- **Emitente / conta do Tiny:** a nota sai da conta do Tiny da loja de
  **origem**, não da matriz. O token vem de `TINY_API_TOKEN_<nome do local de
  origem no Shopify>`; sem essa variável, o rascunho é recusado (nunca cai no
  token da matriz). Exceção: os CDs (Centro de Distribuição 1, 2 e [PRÉ-VENDA]) emitem pela
  conta da matriz (`TINY_API_TOKEN`) — lista `LOCAIS_DA_MATRIZ` em
  `src/lib/integrations/tinyContas.js`. Se a origem estiver em `lojas_fiscais`, o sistema confere
  no Tiny (`info.php`) se o token é mesmo da conta daquele CNPJ antes de criar.
  Nada é gravado sobre a conta: emitir, DANFE e situação usam de novo a conta
  da loja de origem. DANFE e situação de notas antigas (criadas pela matriz)
  caem na conta da matriz se a nota não for achada na da loja; a emissão não —
  rascunho antigo de transferência entre lojas precisa de "Novo rascunho".
  Atenção: renomear o local no Shopify muda o nome da variável.
- **Natureza de operação:** escolhida pelo par origem x destino
  (`src/lib/fiscal/naturezaTransferencia.js`): *consignação* se a
  `natureza_operacao` do destino for de consignação; senão *mesmo estado* ou
  *interestadual*, comparando a `uf` das duas lojas em `lojas_fiscais`. Nome e
  id vêm da conta do Tiny da **origem**, na coluna jsonb
  `lojas_fiscais.naturezas_tiny` da linha dela
  (`{"mesmo_estado": {"id", "nome"}, "interestadual": {...}, "consignacao": {...}}`).
  Os CDs, sem `naturezas_tiny`, seguem usando `natureza_operacao` /
  `natureza_operacao_id` do destino. Sem natureza, o rascunho é recusado.
  Modelo de preenchimento em `supabase/naturezas-por-conta.sql`.
- **Regras por loja de destino** (colunas de `lojas_fiscais`):
  - `natureza_operacao`: (usado pelos CDs e para marcar consignação) nome da natureza no Tiny, de onde sai o CFOP. Tem que
    ser **idêntico** ao cadastro de naturezas do Tiny (acentos e maiúsculas
    inclusos) — um nome que não existe lá vira, em silêncio, a natureza padrão
    da conta ("Venda para contribuinte"). Vazia, o rascunho é recusado.
  - `natureza_operacao_id`: id da mesma natureza no Tiny. É o que define a
    natureza na nota — o Tiny ignorou o nome mesmo idêntico ao cadastro. Vazio,
    o rascunho é recusado. Antes de emitir, a tela confere no Tiny se a nota
    ficou com a natureza pedida e recusa se não ficou.
  - `base_valor`: `custo` (padrão, `unitCost` do Shopify; sem custo, cai no
    preço de venda e a tela avisa) ou `venda` (preço da variante).
  - `desconto_percentual`: % abatido do valor de cada item (padrão 0).
- **Nº da NF:** nunca é digitado — vem da nota autorizada no Tiny. É gravado
  na emissão e, quando a autorização demora ou a nota é emitida direto no
  Tiny, a tela confere sozinha as linhas da página aberta
  (`/api/transferencias/[id]/situacao`); há também o botão "Conferir no Tiny".
- **Novo rascunho:** com rascunho já criado (e nota não emitida), o botão
  "Novo rascunho" remonta a nota a partir do Shopify e de `lojas_fiscais` e
  cria outro rascunho no Tiny (`POST .../rascunho` com `substituir: true`) —
  útil depois de corrigir o cadastro da loja. O antigo vai para
  `tiny_notas_substituidas`, para ser cancelado à mão no Tiny.
- **Reemitir:** transferência com nota já emitida tem o botão "Reemitir":
  com uma confirmação, cria um novo rascunho (`POST .../rascunho` com
  `reemitir: true`, que exige a trava de emissão ligada) e emite a nota nova.
  O registro volta a "não emitida" antes da emissão e a nota antiga vai para
  `tiny_notas_substituidas` — **a NF anterior continua valendo até ser
  cancelada à mão no Tiny.** Já emitidas também podem ser marcadas para
  "Emitir selecionadas": a confirmação única do lote avisa quantas serão
  reemitidas e vale para todas. "Emitir todas com rascunho" e o "marcar a
  página" continuam ignorando as já emitidas.
- **Editar rascunho (opcional):** `/transferencias/[id]/rascunho/editar`. Salvar cria um NOVO rascunho no Tiny e o
  antigo fica em `tiny_notas_substituidas`, para ser cancelado à mão lá.
- **DANFE:** `/api/transferencias/[id]/danfe` pega o id da nota no Supabase e
  redireciona para o link do Tiny (antes de emitir, sai como prévia sem valor
  fiscal).

---

## Mapa do projeto

O projeto segue uma organização orientada a **features**: cada domínio
(`inicio`, `sysinfo`, `pedidos`, `rascunhos`) tem sua própria pasta de componentes e
hooks em `src/features/`, e o que é compartilhado entre eles (integrações
externas, acesso a dados, regras fiscais, utilitários) fica isolado em
`src/lib/`. As rotas em `src/app/` são a "casca" de roteamento do Next.js —
cada `page.js` reexporta o componente da feature correspondente, e cada
`route.js` de API importa o que precisa de `src/lib/`.

```
src/
  app/
    page.js                          Tela inicial com atalhos -> features/inicio
    sysinfo/page.js                  Diagnóstico das integrações -> features/sysinfo
    pedidos/page.js                  Tela única de atacado -> features/pedidos
    pedidos/[id]/rascunho/page.js            Conferência e inclusão do rascunho -> features/rascunhos
    pedidos/[id]/rascunho/editar/page.js     Redireciona para /pedidos (rascunho enviado não é editado)
    rascunhos/page.js                Redireciona para /pedidos (endereço antigo)
    layout.js                        Cabeçalho + CSS global
    api/saude/route.js               Testa Shopify, Tiny e Supabase
    api/pedidos/route.js             Página de 50 pedidos (cursor do Shopify) + busca +
                                      classificação + situação fiscal (inclui rascunhos
                                      pendentes de pedidos mais antigos na 1ª página)
    api/pedidos/[id]/preview/        Monta o payload da nota que a tela do rascunho
                                      consome (só leitura)
    api/pedidos/[id]/rascunho/       Cria/edita o rascunho no Tiny (escreve em produção)
    api/pedidos/[id]/situacao/       Confere no Tiny se a nota já foi emitida e o nº da NF
    api/pedidos/[id]/danfe/          Resolve e redireciona pro link do DANFE
    api/pedidos/[id]/emitir/         Emite a nota (irreversível, travado)
    api/config/permitir-emissao/     Liga/desliga a trava de emissão
    pedidos/transportadoras/page.js  Cadastro de transportadoras -> features/transportadoras
    api/transportadoras/             Lista/cria transportadoras; [id] edita;
                                      [id]/clientes lista/anexa CNPJs e
                                      [id]/clientes/[cnpj] remove o anexo
    boletos/page.js                  Status dos boletos e nº da NF -> features/boletos
    api/boletos/                     Lista os pedidos com boleto; [id] grava status e nº da NF;
                                      caixa/ grava o boleto baixado pela extensão,
                                      caixa/[nossoNumero]/pdf abre o PDF de um título
    transferencias/page.js           Controle de transferências -> features/transferencias
    api/transferencias/              Lista transferências + situação fiscal; subrotas
                                      [id]/preview, [id]/rascunho, [id]/emitir
                                      e [id]/situacao

  components/
    layouts/SiteHeader.js            Cabeçalho de navegação
    ui/Paginacao.js, ui/IconePdf.js,
    ui/Modal.js                      Componentes de UI reaproveitáveis

  features/
    inicio/
      components/Inicio.js           Página inicial: status das integrações
      hooks/useSaude.js
    pedidos/
      components/ControleAtacado.js  Tela única: filtros, rascunho, emissão, nº da NF e DANFE
      hooks/useAtacado.js
    rascunhos/
      components/IncluirRascunho.js  Confere a nota e grava o rascunho no Tiny
      components/EditarRascunho.js   Corrige um rascunho já criado no Tiny
      hooks/useIncluirRascunho.js, hooks/useEditarRascunho.js
    boletos/
      components/ControleBoletos.js  Lista por dia, status do boleto e nº da NF editável
      hooks/useBoletos.js
    transferencias/
      components/ControleTransferencias.js  Filtros, lista, rascunho e emissão das transferências
      hooks/useTransferencias.js
    transportadoras/
      components/CadastroTransportadoras.js  Lista, cadastro/edição e clientes anexados
      hooks/useTransportadoras.js

  lib/
    constants.js                     Constantes de UI compartilhadas
    format.js                        Formatação para exibição na UI
    utils.js                         Formatação de valor, data, CEP, CNPJ, endereço, ids
    db.js                            Histórico, franquias e configurações no Supabase
    caixa/
      nossoNumero.js                 Nosso número da CAIXA e link do PDF do boleto
      boletoPdf.js                   Valor e vencimento lidos da linha digitável do PDF
      statusTitulos.js               Status do boleto (pendente, divergente...) pelos títulos
      caixa.test.js                  Testes (npm test)
    fiscal/
      classificacao.js               Atacado, franquia ou outro, a partir do CNPJ
      inscricaoEstadual.js           IE do cliente: cache no Supabase, senão SintegrAPI
      camposCliente.js                Lista dos campos do cliente exibidos nas telas de rascunho
      montarNota.js                  Pedido do Shopify -> JSON do nota.fiscal.incluir
      montarNotaTransferencia.js     Transferência do Shopify -> JSON do nota.fiscal.incluir
      transporte.js                  Bloco de transporte: Correios ou transportadora do cliente
      transportadoras.js             Validação do cadastro de transportadoras
    integrations/
      shopify.js                     Admin GraphQL API — fonte real dos pedidos
      shopifyTransferencias.js       Transferências e locais
      sintegrapi.js                  Consulta de IE pelo CNPJ no SintegrAPI
      tiny.js                        API 2.0 do Tiny, com as travas de segurança

extensao-caixa/                      Extensão do Chrome que baixa os boletos da CAIXA
                                      (zip em public/ com npm run extensao)

supabase/
  schema.sql                         As oito tabelas: notas, pendências,
                                      configurações, CNPJs de franquia, lojas,
                                      transportadoras, clientes anexados e IEs
  transportadoras.sql                Só as tabelas de transportadoras (migração)
  clientes-ie.sql                    Só a tabela clientes_ie (migração)
  boletos-caixa.sql                  Só a tabela boletos_caixa (migração)
```

Novos fluxos fiscais (transferência entre lojas, devolução) entram como uma
nova pasta em `src/features/<fluxo>/`, reaproveitando o que já existe em
`src/lib/` sem reescrever nada.

---

## Classificação atacado x franquia

A regra é: pedido sem CNPJ é "outro"; com CNPJ, é "franquia" se o CNPJ estiver
cadastrado na tabela `cnpjs_franquia` do Supabase, senão é "atacado"
(`src/lib/fiscal/classificacao.js`). Não há mais lista fixa no código — se a
consulta ao Supabase falhar, o sistema não arrisca classificar como franquia
por engano e trata como se nenhum CNPJ fosse conhecido.

O CNPJ do cliente ainda não tem uma fonte 100% confirmada no Shopify: hoje o
código lê, nessa ordem, metafield do cliente, `company` do endereço, um
`customAttribute` do checkout e por último a observação do pedido — usando o
primeiro valor que tiver 14 dígitos. Os pontos em aberto continuam marcados
com `// TODO` no código.

---

## Importação de produtos para franquias (NF-e → planilha da Olist)

Aba **B2B → Importação de produtos** (`/pedidos/importacao-produtos`;
financeiro e atacado). Das NF-e de venda da Rowa para uma franquia (XML ou
PDF da DANFE), gera as planilhas `.xls` de importação de produtos da Olist da
franquia (uma por categoria: vestuário e acessórios), a planilha de
inventário dos SKUs que a conta já tem e o relatório. Preço de venda do
Shopify; markup confirmado por nota e por categoria. Não grava nada na Olist.

Lógica em `src/lib/franquias-olist/` (porte dos scripts Python de
`docs/referencia-danfe-olist/`, que seguem como especificação; paridade em
`scripts/paridade-python.mjs`). Guia de uso:
`docs/referencia-danfe-olist/COMO_USAR_NO_SAPF.md`. Histórico opcional: rode
`supabase/importacoes-produtos.sql`.

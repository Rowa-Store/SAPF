# Rotação de segredos

Os segredos do SAPF ficam no Infisical, que é a fonte de verdade. O Secret
Sync leva cada valor para as variáveis da Vercel, mas a Vercel só aplica um
valor novo no deploy seguinte. Por isso toda rotação termina num redeploy.

## O que rotaciona e quem rotaciona

| Segredo | Quem rotaciona | Frequência |
|---|---|---|
| `SUPABASE_SECRET_KEY` | Infisical (Secret Rotation "Supabase API Key", nativa) | 30 dias |
| `SAPF_HUB_SECRET` | Workflow `rotacao-segredos` (este repositório) | Mensal, dia 1 |
| `RESEND_API_KEY` | Workflow `rotacao-segredos` | Mensal, dia 1 |
| Shopify, Tiny, SintegrAPI | Troca manual (Secret Reminder no Infisical) | 90 dias |

Todas as rotações automáticas são **dual-phase**: a credencial anterior
continua válida até a rotação seguinte. O workflow também faz um **redeploy
semanal** do SAPF e do Hub (segunda, 07:30 BRT). Isso garante que um valor
rotacionado, inclusive o do Supabase, chegue à produção bem antes de a
credencial anterior ser revogada.

### SAPF_HUB_SECRET

1. O Hub recebe o segredo novo em `SAPF_HUB_SECRET` e guarda o atual do SAPF em
   `SAPF_HUB_SECRET_ANTERIOR`. O hub-rowa aceita os dois (`lib/hub-auth-admin.ts`).
2. O workflow dispara o deploy do Hub e espera o Hub publicado aceitar o
   segredo novo. A checagem é `POST /api/frete/estimativa` com corpo vazio:
   400 quer dizer que autenticou, 401 quer dizer que recusou.
3. Só então grava o segredo novo no SAPF e dispara o deploy do SAPF.

Se parar no meio, o SAPF continua com o segredo atual, que o Hub ainda aceita.
A próxima execução retoma de onde parou.

### RESEND_API_KEY

Cria uma chave nova (sending access) com a chave administrativa e grava a nova
no SAPF. Depois do deploy, apaga a chave de **duas** rotações atrás. Os IDs
ficam em `/rotacao`: `RESEND_API_KEY_ID` e `RESEND_API_KEY_ID_ANTERIOR`.

## Configuração (uma vez)

### 1. Infisical: pasta de controle

No projeto do SAPF, ambiente `prod`, crie a pasta **`/rotacao`** com:

| Segredo | Valor |
|---|---|
| `SAPF_DEPLOY_HOOK` | Deploy Hook da Vercel do SAPF (Settings → Git → Deploy Hooks, branch `main`) |
| `HUB_DEPLOY_HOOK` | Deploy Hook da Vercel do hub-rowa |
| `RESEND_ADMIN_API_KEY` | Chave do Resend com permissão **Full access**, só para a rotação |
| `RESEND_API_KEY_ID` | Opcional: ID da chave usada hoje. Sem ele, a primeira rotação não apaga a chave atual |
| `RESEND_DOMAIN_ID` | Opcional: restringe a chave nova ao domínio rowastore.com.br |

**Confira que o Secret Sync para a Vercel usa só o caminho `/`, sem
subpastas.** O conteúdo de `/rotacao` não pode ir para a Vercel.

### 2. Infisical: hub-rowa

O `SAPF_HUB_SECRET` do Hub precisa vir do Infisical, pelo projeto do hub-rowa
e um Secret Sync para a Vercel do Hub, com o mesmo valor do SAPF.

### 3. Infisical: Machine Identity com OIDC

Crie uma Machine Identity (ex.: `github-rotacao-sapf`) com **OIDC Auth**:

- OIDC Discovery URL e Issuer: `https://token.actions.githubusercontent.com`
- Subject: `repo:Rowa-Store/SAPF:ref:refs/heads/main`
- Audience: `infisical`

Adicione a identity aos projetos do **SAPF** e do **hub-rowa**, com leitura e
escrita no ambiente `prod`.

### 4. GitHub: variáveis do repositório

Em Settings → Secrets and variables → Actions → **Variables** (não são
segredos, são só IDs):

| Variável | Valor |
|---|---|
| `INFISICAL_IDENTITY_ID` | ID da Machine Identity |
| `INFISICAL_SAPF_PROJECT_ID` | ID do projeto do SAPF no Infisical |
| `INFISICAL_HUB_PROJECT_ID` | ID do projeto do hub-rowa no Infisical |
| `HUB_URL` | Endereço do hub-rowa em produção |
| `INFISICAL_URL` | Só se não for `https://app.infisical.com` (ex.: região EU) |
| `INFISICAL_HUB_PATH` | Só se o segredo do Hub não estiver na raiz `/` |

### 5. Primeiro teste

1. Actions → Rotação de segredos → Run workflow → `redeploy`. Confirma o login
   OIDC e os Deploy Hooks.
2. Run workflow → `rotacionar`, alvo `hub`. Depois teste o botão "frete
   divergente" no SAPF.
3. Run workflow → `rotacionar`, alvo `resend`. Depois emita uma nota de teste
   e confira o e-mail.

Se uma rotação falhar, o job fica vermelho e o GitHub avisa por e-mail quem
configurou o agendamento. Os valores de segredo nunca aparecem no log.

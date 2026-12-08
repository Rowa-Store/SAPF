// Áreas do app — fonte única para o menu do cabeçalho e os atalhos da tela inicial.

export const AREAS = [
  {
    href: '/pedidos',
    rotulo: 'B2B',
    descricao: 'Pedidos B2B do Shopify (atacado e franquia): criar o rascunho, emitir a nota fiscal e baixar o DANFE.',
    // Para quem não abre as notas (/pedidos), mas abre uma aba da área.
    entradas: [
      {
        href: '/pedidos/clientes',
        descricao: 'Cadastro dos clientes franqueados: dados, IE, markup e transportadora de cada um.',
      },
    ],
  },
  {
    href: '/varejo',
    rotulo: 'B2C',
    descricao: 'Pedidos do varejo (loja online) do Shopify: criar o rascunho, emitir a nota fiscal e baixar o DANFE.',
  },
  {
    href: '/boletos',
    rotulo: 'Boletos',
    descricao: 'Pedidos pagos com boleto: o nº da NF de cada um e o status do boleto (emitido ou pendente).',
  },
  {
    href: '/transferencias',
    rotulo: 'Transferências',
    descricao: 'Transferências de estoque entre lojas e a nota fiscal de cada uma.',
  },
  {
    href: '/pecas',
    rotulo: 'Peças',
    descricao: 'Em que rascunhos e pedidos do Shopify estão as peças digitadas, por cor e tamanho, com PDF para separar.',
  },
  {
    href: '/olist',
    rotulo: 'Olist',
    descricao: 'Compara um produto do Shopify com a Olist, lado a lado, e traz do Shopify o que estiver diferente ou faltando.',
  },
  {
    href: '/gtin',
    rotulo: 'GTIN',
    descricao: 'Script para corrigir os GTINs dos itens de uma nota direto na Olist.',
  },
  {
    href: '/acessos',
    rotulo: 'Acessos',
    descricao: 'Usuários do SAP: dar acesso, promover ou rebaixar o papel, redefinir a senha e remover.',
  },
  {
    href: '/sysinfo',
    rotulo: 'Sys Info',
    descricao: 'Diagnóstico das integrações (Shopify, Tiny, Supabase).',
  },
];

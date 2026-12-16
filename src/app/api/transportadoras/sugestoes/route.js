// /api/transportadoras/sugestoes — "Buscar nas NFs" da tela de
// transportadoras: descobre, pelas notas já emitidas para o cliente, qual
// transportadora ele usa, e cadastra/anexa depois da conferência na tela.
//
//   - GET  ?cnpj=  lê no Tiny as últimas NFs de saída do cliente (só leitura)
//          e devolve a transportadora da mais recente que não seja Correios,
//          junto com a do nosso cadastro que tem o mesmo CNPJ, se houver.
//   - POST { cnpj, nome, transportadora } cadastra a transportadora (se o
//          CNPJ dela ainda não estiver no cadastro) e anexa o cliente a ela —
//          movendo de outra, se ele já tiver uma. Grava só no Supabase.
//
// Um cliente por chamada: cada um custa até 1 + MAX_NOTAS chamadas ao Tiny,
// e a tela vai um por vez para não estourar o limite por minuto da API.

import {
  anexarClienteTransportadora,
  criarTransportadora,
  transportadoraDoCliente,
  transportadoraPorCnpj,
} from '@/lib/db';
import { ehCorreios, faltantesDaTransportadora, transportadoraDoXml } from '@/lib/fiscal/transportadoraDaNota';
import { lerCnpjCliente, validarTransportadora } from '@/lib/fiscal/transportadoras';
import { erroDeLimite, notasDeSaidaDoCliente, obterXmlNota } from '@/lib/integrations/tiny';
import { erroJson } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** Quantas das notas mais recentes ler até achar uma transportadora. */
const MAX_NOTAS = 5;

/** No limite por minuto do Tiny (nada foi gravado), espera e tenta de novo. */
async function comEspera(chamada) {
  for (let tentativa = 0; ; tentativa++) {
    try {
      return await chamada();
    } catch (erro) {
      if (!erroDeLimite(erro.message) || tentativa >= 2) throw erro;
      await new Promise((resolver) => setTimeout(resolver, 30_000));
    }
  }
}

export async function GET(request) {
  const { cnpj, erro: erroCnpj } = lerCnpjCliente(new URL(request.url).searchParams.get('cnpj'));
  if (erroCnpj) return erroJson(erroCnpj, 400);

  let notas;
  try {
    notas = await comEspera(() => notasDeSaidaDoCliente(cnpj));
  } catch (erro) {
    return erroJson(`Não foi possível pesquisar as notas no Tiny: ${erro.message}`, 502);
  }

  const lidas = [];
  let sugestao = null;
  let notaDaSugestao = null;
  for (const nota of notas.slice(0, MAX_NOTAS)) {
    let xml;
    try {
      xml = await comEspera(() => obterXmlNota(nota.id));
    } catch (erro) {
      lidas.push({ ...nota, erro: erro.message });
      continue;
    }
    // Sem nfeProc = nota não autorizada (rascunho, cancelada…): não conta.
    if (!xml) {
      lidas.push({ ...nota, autorizada: false });
      continue;
    }
    const t = transportadoraDoXml(xml);
    lidas.push({ ...nota, autorizada: true, transportadora: t?.nome ?? null, correios: ehCorreios(t) });
    if (t && !ehCorreios(t)) {
      sugestao = t;
      notaDaSugestao = nota;
      break;
    }
  }

  const [noCadastro, atual] = await Promise.all([
    sugestao ? transportadoraPorCnpj(sugestao.cnpj) : { ok: true, transportadora: null },
    transportadoraDoCliente(cnpj),
  ]);
  if (!noCadastro.ok || !atual.ok) return erroJson(`Não foi possível ler o cadastro: ${noCadastro.erro ?? atual.erro}`, 502);

  return Response.json({
    cnpj,
    totalNotas: notas.length,
    lidas,
    sugestao,
    nota: notaDaSugestao,
    faltam: sugestao ? faltantesDaTransportadora(sugestao) : [],
    existente: noCadastro.transportadora,
    atual: atual.transportadora,
  });
}

export async function POST(request) {
  const corpo = await request.json().catch(() => null);
  if (!corpo) return erroJson('Corpo da requisição inválido: era esperado um JSON.', 400);

  const { cnpj, erro: erroCnpj } = lerCnpjCliente(corpo.cnpj);
  if (erroCnpj) return erroJson(erroCnpj, 400);

  const dados = corpo.transportadora;
  const problema = validarTransportadora(dados);
  if (problema) return erroJson(problema, 400);

  // Mesmo CNPJ já cadastrado: usa o cadastro (não sobrescreve os dados dele).
  const busca = await transportadoraPorCnpj(dados.cnpj);
  if (!busca.ok) return erroJson(`Não foi possível ler o cadastro: ${busca.erro}`, 502);
  let transportadora = busca.transportadora;
  const criada = !transportadora;
  if (criada) {
    const resultado = await criarTransportadora({ ...dados, ativo: true });
    if (!resultado.ok) return erroJson(`Não foi possível cadastrar a transportadora: ${resultado.erro}`, 502);
    transportadora = resultado.transportadora;
  }

  const anexo = await anexarClienteTransportadora({
    transportadoraId: transportadora.id,
    cnpj,
    nome: corpo.nome,
    mover: true,
  });
  if (!anexo.ok && !anexo.jaAnexado) {
    return erroJson(`Transportadora ${criada ? 'cadastrada' : 'encontrada'}, mas o anexo falhou: ${anexo.erro}`, 502);
  }

  return Response.json({ transportadora, criada, movido: !!anexo.movido }, { status: 201 });
}

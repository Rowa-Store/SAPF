// POST /api/pedidos/[id]/emitir — emite a nota no Tiny (dá valor fiscal).
//
// ESTE ENDPOINT É IRREVERSÍVEL — a tela de atacado pede confirmação antes.
// Antes de emitir, garante o cliente como Contribuinte ICMS no cadastro do
// Tiny (ver tiny.js) — sem isso a nota do atacado não sai. Depois de emitir,
// lê o número da NF da nota autorizada e grava no Supabase e, se o cliente é
// franquia, completa o cadastro dele com o que a nota tem e ele não e manda a
// nota (XML + link do DANFE) para o e-mail do cadastro.

import {
  conferirNatureza,
  emitirNota,
  erroDeLimite,
  garantirContribuinteIcms,
  obterNota,
  obterSituacaoNota,
} from '@/lib/integrations/tiny';
import { NATUREZA_VAREJO, clienteComCpf } from '@/lib/fiscal/montarNota';
import {
  anotarErro,
  obterRascunhoCriado,
  atualizarNotaEmitida,
  atualizarFranquia,
  franquiaPorCnpj,
  registrarNumeroNf,
  statusPorPedido,
} from '@/lib/db';
import { faltantesDaNota } from '@/lib/fiscal/franquias';
import { enviarNotaParaFranquia } from '@/lib/fiscal/emailNotaFranquia';
import { erroJson, paraGid, recusaPorDataDeEmissao } from '@/lib/utils';
import { usuarioAtual } from '@/lib/supabase/sessao';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Recusa a emissão e guarda a mensagem para o "Ver erro" da linha. O limite
 * de chamadas do Tiny responde 429 sem guardar erro: nada foi emitido, e a
 * emissão em lote espera e tenta de novo.
 */
async function falhou(gid, mensagem, status) {
  if (erroDeLimite(mensagem)) return erroJson(mensagem, 429, { limite: true });
  await anotarErro(gid, mensagem);
  return erroJson(mensagem, status);
}

export async function POST(request, { params }) {
  const { id } = await params;
  const gid = paraGid(id);

  // O id da nota vem do Supabase, não do navegador: emitir a nota errada é o
  // pior erro possível aqui.
  const situacao = (await statusPorPedido([gid]))[gid];
  if (situacao?.status !== 'rascunho_criado' || !situacao.tiny_nota_id) {
    return erroJson('Este pedido ainda não tem rascunho criado no Tiny.', 400);
  }
  if (situacao.nota_emitida) return erroJson('Esta nota já foi emitida.', 409);


  const tinyNotaId = situacao.tiny_nota_id;

  // O cliente vem do payload que foi para o Tiny neste rascunho. Emitir sem
  // Contribuinte ICMS seria irreversível — então aqui a falha bloqueia.
  const rascunho = await obterRascunhoCriado(gid);
  const cliente = rascunho.rascunho?.payload_enviado?.nota_fiscal?.cliente;
  if (!cliente?.cpf_cnpj) {
    return falhou(
      gid,
      'Não foi possível ler o cliente do rascunho para conferir o Contribuinte ICMS' +
        `${rascunho.erro ? `: ${rascunho.erro}` : ''}. A nota não foi emitida.`,
      502
    );
  }
  const recusaData = recusaPorDataDeEmissao(rascunho.rascunho?.payload_enviado?.nota_fiscal);
  if (recusaData) return falhou(gid, recusaData, 422);
  // Varejo (/varejo) e cliente com CPF: é venda para não contribuinte: em vez do Contribuinte
  // ICMS, confere a natureza — o Tiny troca em silêncio um nome que não está
  // no cadastro pela natureza padrão (de contribuinte), e a nota sairia com o
  // CFOP errado.
  const naoContribuinte = rascunho.rascunho?.classificacao === 'varejo' || clienteComCpf(cliente);
  if (naoContribuinte) {
    let natureza;
    try {
      natureza = conferirNatureza(await obterNota(tinyNotaId), NATUREZA_VAREJO);
    } catch (erro) {
      return falhou(gid, `Não foi possível ler a nota ${tinyNotaId} no Tiny: ${erro.message}. A nota não foi emitida.`, 502);
    }
    if (!natureza.ok) {
      return falhou(
        gid,
        `A nota ${tinyNotaId} está no Tiny com a natureza "${natureza.naNota ?? '(vazia)'}", não "${NATUREZA_VAREJO}". ` +
          'Confira o cadastro de naturezas de operação no Tiny e refaça o rascunho. A nota não foi emitida.',
        422
      );
    }
  }
  const contribuinte = naoContribuinte ? { ok: true } : await garantirContribuinteIcms(cliente.cpf_cnpj, { clienteNota: cliente });
  if (!contribuinte.ok) {
    return falhou(
      gid,
      `${contribuinte.mensagem} A nota não foi emitida — marque o cliente como Contribuinte ICMS no Tiny e tente de novo.`,
      502
    );
  }

  try {
    await emitirNota(tinyNotaId);
  } catch (erro) {
    return falhou(gid, erro.message, 502);
  }

  // Quem emitiu, para a contagem de notas por usuário. Sem sessão legível
  // (não deveria acontecer: o middleware exige login), grava sem o usuário.
  const usuario = await usuarioAtual().catch((erro) => {
    console.error(`[emitir] Nota ${tinyNotaId} emitida, mas não foi possível ler o usuário logado:`, erro);
    return null;
  });
  const registro = await atualizarNotaEmitida(gid, true, { emitidaPor: usuario?.email ?? null });
  if (!registro.ok) {
    console.error(`[emitir] Nota ${tinyNotaId} emitida no Tiny, mas falhou ao registrar no Supabase:`, registro.erro);
  }

  // A autorização na SEFAZ pode demorar: sem número agora, a tela confere de
  // novo depois (/api/pedidos/[id]/situacao). Falhar aqui não é erro da emissão.
  let numeroNf = null;
  try {
    numeroNf = (await obterSituacaoNota(tinyNotaId)).numero;
    if (numeroNf) await registrarNumeroNf({ orderId: gid, numeroNf });
  } catch (erro) {
    console.error(`[emitir] Nota ${tinyNotaId} emitida, mas não foi possível ler o número no Tiny:`, erro);
  }

  const franquia = await completarCadastroFranquia(cliente);
  // Sem número, a nota ainda não foi autorizada: quem manda o e-mail é a
  // conferência da tela B2B, quando o número chegar.
  let emailFranquia = null;
  if (franquia && numeroNf) emailFranquia = await enviarNotaParaFranquia({ orderId: gid, tinyNotaId, franquia });
  else if (franquia) emailFranquia = { aviso: 'O e-mail com a nota vai para a franquia quando a SEFAZ autorizar.' };

  return Response.json({
    ok: true,
    tinyNotaId,
    numeroNf,
    emailFranquia,
    mensagem: 'Nota emitida no Tiny.',
  });
}

/** Preenche os campos vazios do cadastro da franquia (/pedidos/clientes) com
 *  os dados do cliente na nota e devolve o cadastro já completo — null quando
 *  o cliente não é franquia ativa. A nota já foi emitida: falha aqui só loga. */
async function completarCadastroFranquia(clienteNota) {
  let franquia = null;
  try {
    const consulta = await franquiaPorCnpj(clienteNota.cpf_cnpj);
    if (!consulta.ok) throw new Error(consulta.erro);
    if (!consulta.franquia || consulta.franquia.ativo === false) return null;
    franquia = consulta.franquia;
    const faltantes = faltantesDaNota(franquia, clienteNota);
    if (!Object.keys(faltantes).length) return franquia;
    const gravacao = await atualizarFranquia(franquia.cnpj, faltantes);
    if (!gravacao.ok) throw new Error(gravacao.erro);
    return { ...franquia, ...faltantes };
  } catch (erro) {
    console.error(`[emitir] Nota emitida, mas não foi possível completar o cadastro da franquia ${clienteNota.cpf_cnpj}:`, erro);
    return franquia;
  }
}

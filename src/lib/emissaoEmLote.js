// Fila da emissão em lote (notas B2B e transferências): uma nota por vez, na
// ordem da tela, com uma pausa entre elas.
//
// A API do Tiny (Olist) tem limite de chamadas por minuto, e cada emissão faz
// de 3 a 5 chamadas (lê a nota / o cadastro do cliente, emite, lê o nº da NF).
// Daí a pausa entre as notas; se mesmo assim o Tiny recusar por limite, a
// rota responde 429 — nada foi emitido — e a fila espera um minuto e tenta a
// MESMA nota de novo, algumas vezes, antes de dar a nota como falha.
//
// Cancelar para a fila antes da próxima nota (inclusive no meio de uma pausa
// ou da espera do limite). A nota que já está no Tiny não é interrompida:
// cortar a requisição no meio deixaria sem saber se ela saiu.

export const PAUSA_ENTRE_NOTAS_MS = 4000;

/**
 * true quando a resposta de uma rota foi o limite de chamadas do Tiny: 429,
 * ou a mensagem do Tiny ("API Bloqueada - Excedido o número de acessos") vinda
 * em outro status. Só vale para passos que não gravaram nada ao falhar
 * (criar o rascunho, emitir).
 */
export function recusaPorLimite(erro) {
  return erro?.status === 429 || /api bloqueada|excedido o n[uú]mero de acessos/i.test(String(erro?.message ?? ''));
}

/** Monta o erro de uma nota que o lote não cria sozinho: os alertas do preview pedem conferência. */
export function erroDeConferencia(alertas) {
  return new Error(
    'Precisa de conferência antes de criar a nota — use "Criar e emitir" na linha:\n' +
      alertas.map((a) => `• ${a}`).join('\n')
  );
}
export const ESPERA_LIMITE_S = 60;
export const TENTATIVAS_NO_LIMITE = 5;

const esperarPadrao = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

/**
 * Espera `ms` em passos de 1 s, conferindo o cancelamento a cada passo.
 * `aoContar(segundosRestantes)` a cada passo. false se cancelaram no meio.
 */
async function esperarCancelavel(ms, { deveParar, esperar, aoContar }) {
  for (let restante = ms; restante > 0; restante -= 1000) {
    if (deveParar()) return false;
    aoContar?.(Math.ceil(restante / 1000));
    await esperar(Math.min(1000, restante));
  }
  return !deveParar();
}

/**
 * Emite `itens` um por vez.
 *
 * `emitirUm(item)` nunca lança: devolve `{ ok: true, corpo }`,
 * `{ ok: false, erro }` ou `{ ok: false, limite: true, erro }` (o Tiny recusou
 * por excesso de chamadas — nada foi emitido).
 *
 * `aoMudar({ atual, indice, esperandoLimite })` avisa a tela do andamento:
 * `esperandoLimite` são os segundos que faltam para tentar de novo.
 *
 * Devolve `{ emitidas: [{ item, corpo }], falhas: [{ item, erro }],
 * naoEnviadas: [item], cancelado }`.
 */
export async function emitirEmLote(
  itens,
  {
    emitirUm,
    deveParar = () => false,
    aoMudar = () => {},
    esperar = esperarPadrao,
    pausaMs = PAUSA_ENTRE_NOTAS_MS,
    esperaLimiteS = ESPERA_LIMITE_S,
    tentativasNoLimite = TENTATIVAS_NO_LIMITE,
  }
) {
  const resultado = { emitidas: [], falhas: [], naoEnviadas: [], cancelado: false };
  const parar = (indice) => {
    resultado.cancelado = true;
    resultado.naoEnviadas = itens.slice(indice);
    return resultado;
  };

  for (let indice = 0; indice < itens.length; indice += 1) {
    const item = itens[indice];
    if (deveParar()) return parar(indice);
    if (indice > 0) {
      aoMudar({ atual: null, indice, esperandoLimite: null });
      if (!(await esperarCancelavel(pausaMs, { deveParar, esperar }))) return parar(indice);
    }

    for (let tentativa = 0; ; tentativa += 1) {
      aoMudar({ atual: item, indice, esperandoLimite: null });
      const r = await emitirUm(item);
      if (r.ok) {
        resultado.emitidas.push({ item, corpo: r.corpo });
        break;
      }
      if (!r.limite || tentativa >= tentativasNoLimite) {
        resultado.falhas.push({ item, erro: r.erro });
        break;
      }
      const seguiu = await esperarCancelavel(esperaLimiteS * 1000, {
        deveParar,
        esperar,
        aoContar: (s) => aoMudar({ atual: item, indice, esperandoLimite: s }),
      });
      if (!seguiu) return parar(indice);
    }
  }
  return resultado;
}

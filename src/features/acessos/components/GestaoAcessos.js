// /acessos — usuários do SAP e o papel de cada um (só admin): dar acesso
// (criando o login com senha), promover ou rebaixar o papel, redefinir a
// senha e remover o acesso (com ou sem o login). Regras de cada papel em
// src/lib/acessos.js; travas (próprio papel, último admin) em gestaoAcessos.js.

'use client';

import Modal from '@/components/ui/Modal';
import { PAPEIS } from '@/lib/acessos';
import { formatarDataHoraCurta } from '@/lib/format';
import { DESCRICAO_PAPEIS, SENHA_MINIMA } from '@/lib/gestaoAcessos';
import { useAcessos } from '../hooks/useAcessos';

const TITULOS = { novo: 'Novo acesso', editar: 'Editar acesso', remover: 'Remover acesso' };

function Aviso({ texto }) {
  return (
    texto && (
      <div className="aviso">
        <p style={{ margin: 0 }}>{texto}</p>
      </div>
    )
  );
}

function Rodape({ fechar, salvando, desabilitado, rotulo, rotuloSalvando }) {
  return (
    <div className="rodape-modal">
      <button type="button" className="secundario" onClick={fechar}>
        Cancelar
      </button>
      <button type="submit" disabled={salvando || desabilitado}>
        {salvando ? rotuloSalvando : rotulo}
      </button>
    </div>
  );
}

function FormularioAcesso({ formulario, eu, atualizarCampo, salvar, fechar }) {
  const { modo, usuario, dados, salvando, erro } = formulario;
  const novo = modo === 'novo';
  const proprio = usuario?.email === eu;
  const papelMudou = !novo && dados.papel !== (usuario.papel ?? '');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        salvar();
      }}
    >
      <div className="campos">
        <div className="campo-largo">
          <label htmlFor="acesso-email">E-mail *</label>
          <input
            id="acesso-email"
            type="email"
            autoFocus={novo}
            readOnly={!novo}
            required
            value={dados.email}
            onChange={(e) => atualizarCampo('email', e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="acesso-papel">Papel *</label>
          <select
            id="acesso-papel"
            value={dados.papel}
            disabled={proprio}
            required
            onChange={(e) => atualizarCampo('papel', e.target.value)}
          >
            {!dados.papel && (
              <option value="" disabled>
                {novo ? 'Escolha…' : 'Sem acesso'}
              </option>
            )}
            {Object.entries(PAPEIS).map(([valor, rotulo]) => (
              <option key={valor} value={valor}>
                {rotulo}
              </option>
            ))}
          </select>
          <div className="fraco">
            {proprio ? 'Seu próprio papel só outro admin muda.' : DESCRICAO_PAPEIS[dados.papel] ?? ''}
          </div>
        </div>
        <div>
          <label htmlFor="acesso-senha">{novo ? 'Senha' : 'Nova senha'}</label>
          <input
            id="acesso-senha"
            type="password"
            autoComplete="new-password"
            minLength={SENHA_MINIMA}
            value={dados.senha}
            onChange={(e) => atualizarCampo('senha', e.target.value)}
          />
          <div className="fraco">
            {novo
              ? `Obrigatória se o e-mail ainda não tem login (mín. ${SENHA_MINIMA}).`
              : usuario.temLogin
                ? 'Vazio = mantém a senha atual.'
                : 'Este e-mail não tem login: crie pelo Novo acesso.'}
          </div>
        </div>
      </div>
      {papelMudou && usuario.papel && (
        <p className="fraco">
          {PAPEIS[usuario.papel]} → <strong>{PAPEIS[dados.papel]}</strong>. Vale na próxima página que a pessoa abrir.
        </p>
      )}
      <Aviso texto={erro} />
      <Rodape
        fechar={fechar}
        salvando={salvando}
        desabilitado={!dados.email.trim() || !dados.papel || (!novo && !papelMudou && !dados.senha)}
        rotulo={novo ? 'Dar acesso' : 'Salvar alterações'}
        rotuloSalvando="Salvando…"
      />
    </form>
  );
}

function ConfirmarRemocao({ formulario, atualizarCampo, salvar, fechar }) {
  const { usuario, dados, salvando, erro } = formulario;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        salvar();
      }}
    >
      <p style={{ marginTop: 0 }}>
        <strong>{usuario.email}</strong>{' '}
        {usuario.papel
          ? `deixa de ser ${PAPEIS[usuario.papel]} e não vê mais nenhuma área do SAP.`
          : 'já está sem acesso.'}
      </p>
      {usuario.temLogin && (
        <label className="campo-check">
          <input
            type="checkbox"
            checked={dados.removerLogin}
            onChange={(e) => atualizarCampo('removerLogin', e.target.checked)}
          />
          Apagar também o login — a pessoa não consegue mais entrar (para voltar, crie de novo)
        </label>
      )}
      <Aviso texto={erro} />
      <Rodape
        fechar={fechar}
        salvando={salvando}
        desabilitado={!usuario.papel && !dados.removerLogin}
        rotulo="Remover"
        rotuloSalvando="Removendo…"
      />
    </form>
  );
}

export default function GestaoAcessos() {
  const { usuarios, eu, erro, aviso, setAviso, formulario, abrirNovo, abrirEdicao, abrirRemocao, atualizarCampo, salvar, fechar } =
    useAcessos();

  return (
    <>
      <div className="cabecalho-pagina">
        <h2>Acessos</h2>
        <div className="grupo-botoes">
          <button onClick={abrirNovo}>Novo acesso</button>
        </div>
      </div>

      {aviso && (
        <div className="aviso aviso-ok aviso-fechavel">
          <p style={{ margin: 0 }}>{aviso}</p>
          <button className="secundario pequeno" onClick={() => setAviso(null)} aria-label="Fechar aviso">
            Fechar
          </button>
        </div>
      )}

      {erro && (
        <div className="aviso">
          <strong>Não foi possível carregar os acessos.</strong>
          <p>{erro}</p>
          <p>Confira em Sys Info se o Supabase está configurado (SUPABASE_SERVICE_ROLE_KEY) e se supabase/acessos.sql já foi rodado.</p>
        </div>
      )}

      {!usuarios ? (
        !erro && <p className="fraco">Carregando acessos…</p>
      ) : usuarios.length === 0 ? (
        <div className="vazio">Nenhum usuário ainda.</div>
      ) : (
        <div className="tabela-rolavel">
          <table className="tabela-controle">
            <thead>
              <tr>
                <th>E-mail</th>
                <th>Papel</th>
                <th>Último login</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {usuarios.map((u) => (
                <tr key={u.email}>
                  <td>
                    <span className="forte">{u.email}</span> {u.email === eu && <span className="marca marca-outro">você</span>}
                  </td>
                  <td>
                    {u.papel ? (
                      <span className={`marca ${u.papel === 'admin' ? 'marca-ok' : 'marca-outro'}`}>{PAPEIS[u.papel] ?? u.papel}</span>
                    ) : (
                      <span className="marca marca-erro">sem acesso</span>
                    )}
                  </td>
                  <td>
                    {u.temLogin ? (
                      formatarDataHoraCurta(u.ultimoLogin)
                    ) : (
                      <span className="fraco">sem login</span>
                    )}
                  </td>
                  <td>
                    <div className="acoes-linha">
                      <button className="pequeno secundario" onClick={() => abrirEdicao(u)}>
                        {u.papel ? 'Editar' : 'Dar acesso'}
                      </button>
                      {u.email !== eu && (
                        <button className="pequeno secundario" onClick={() => abrirRemocao(u)}>
                          Remover
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="fraco">
        Mudanças de papel valem na próxima página que a pessoa abrir. Ninguém muda o próprio papel, e sempre fica pelo
        menos um admin.
      </p>

      <Modal aberto={!!formulario} titulo={formulario ? TITULOS[formulario.modo] : ''} aoFechar={fechar} largura="40rem">
        {formulario &&
          (formulario.modo === 'remover' ? (
            <ConfirmarRemocao formulario={formulario} atualizarCampo={atualizarCampo} salvar={salvar} fechar={fechar} />
          ) : (
            <FormularioAcesso formulario={formulario} eu={eu} atualizarCampo={atualizarCampo} salvar={salvar} fechar={fechar} />
          ))}
      </Modal>
    </>
  );
}

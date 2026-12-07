'use client';

import { useCallback, useEffect, useState } from 'react';

const METODO = { novo: 'POST', editar: 'PUT', remover: 'DELETE' };

/**
 * /acessos — lista de usuários e a janela aberta: `formulario` é
 * { modo: 'novo' | 'editar' | 'remover', usuario?, dados, salvando, erro }.
 */
export function useAcessos() {
  const [usuarios, setUsuarios] = useState(null);
  const [eu, setEu] = useState(null);
  const [erro, setErro] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [formulario, setFormulario] = useState(null);

  const carregar = useCallback(async () => {
    try {
      const resposta = await fetch('/api/acessos', { cache: 'no-store' });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok) throw new Error(corpo.erro ?? 'Falha ao carregar os acessos.');
      setUsuarios(corpo.usuarios);
      setEu(corpo.eu);
      setErro(null);
    } catch (e) {
      setErro(e.message);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const abrir = (modo, usuario) =>
    setFormulario({
      modo,
      usuario,
      dados: { email: usuario?.email ?? '', papel: usuario?.papel ?? '', senha: '', removerLogin: false },
      salvando: false,
      erro: null,
    });

  const atualizarCampo = (campo, valor) =>
    setFormulario((f) => ({ ...f, dados: { ...f.dados, [campo]: valor }, erro: null }));

  async function salvar() {
    const { modo, dados } = formulario;
    setFormulario((f) => ({ ...f, salvando: true, erro: null }));
    try {
      const resposta = await fetch('/api/acessos', {
        method: METODO[modo],
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...dados, papel: dados.papel || null, senha: dados.senha || null }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok) throw new Error(corpo.erro ?? 'Falha ao salvar.');
      setFormulario(null);
      setAviso(
        modo === 'novo'
          ? `${dados.email} agora tem acesso. Passe a senha para a pessoa entrar.`
          : modo === 'editar'
            ? `Acesso de ${dados.email} atualizado. Vale na próxima página que a pessoa abrir.`
            : dados.removerLogin
              ? `${dados.email} foi removido, com o login.`
              : `${dados.email} ficou sem acesso (o login continua).`
      );
      carregar();
    } catch (e) {
      setFormulario((f) => ({ ...f, salvando: false, erro: e.message }));
    }
  }

  return {
    usuarios,
    eu,
    erro,
    aviso,
    setAviso,
    formulario,
    abrirNovo: () => abrir('novo'),
    abrirEdicao: (u) => abrir('editar', u),
    abrirRemocao: (u) => abrir('remover', u),
    atualizarCampo,
    salvar,
    fechar: () => setFormulario(null),
  };
}

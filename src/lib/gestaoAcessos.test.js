import { test } from 'node:test';
import assert from 'node:assert/strict';
import { juntarUsuarios, lerAcesso, motivoParaBloquear } from './gestaoAcessos.js';

test('lerAcesso normaliza o e-mail e valida papel e senha', () => {
  assert.deepEqual(lerAcesso({ email: '  Ana@Rowa.com.br ', papel: 'varejo', senha: '' }).dados, {
    email: 'ana@rowa.com.br',
    papel: 'varejo',
    senha: null,
  });
  assert.ok(lerAcesso({ email: 'sem-arroba', papel: 'varejo' }).erro);
  assert.ok(lerAcesso({ email: 'a@b.com', papel: 'dono' }).erro);
  assert.ok(lerAcesso({ email: 'a@b.com', papel: 'toString' }).erro);
  assert.ok(lerAcesso({ email: 'a@b.com' }).erro);
  assert.equal(lerAcesso({ email: 'a@b.com' }, { exigirPapel: false }).dados.papel, null);
  assert.ok(lerAcesso({ email: 'a@b.com', papel: 'admin', senha: '123' }).erro);
  assert.equal(lerAcesso({ email: 'a@b.com', papel: 'admin', senha: '123456' }).dados.senha, '123456');
});

test('juntarUsuarios casa login e papel pelo e-mail', () => {
  const lista = juntarUsuarios(
    [
      { email: 'Bia@x.com', last_sign_in_at: '2026-12-01T10:00:00Z', created_at: '2026-01-01T00:00:00Z' },
      { email: 'sem.papel@x.com', last_sign_in_at: null, created_at: '2026-02-01T00:00:00Z' },
      { email: null },
    ],
    [
      { email: 'bia@x.com', papel: 'admin', criado_em: '2026-01-02T00:00:00Z' },
      { email: 'so.tabela@x.com', papel: 'varejo', criado_em: '2026-03-01T00:00:00Z' },
    ]
  );
  assert.deepEqual(
    lista.map((u) => [u.email, u.papel, u.temLogin]),
    [
      ['bia@x.com', 'admin', true],
      ['sem.papel@x.com', null, true],
      ['so.tabela@x.com', 'varejo', false],
    ]
  );
  assert.equal(lista[0].ultimoLogin, '2026-12-01T10:00:00Z');
});

test('ninguém mexe no próprio papel nem tira o último admin', () => {
  const base = { alvo: 'b@x.com', quem: 'a@x.com', totalAdmins: 2 };
  assert.equal(motivoParaBloquear({ ...base, papelAtual: 'varejo', novoPapel: 'admin' }), null); // promover
  assert.equal(motivoParaBloquear({ ...base, papelAtual: 'admin', novoPapel: 'varejo' }), null); // rebaixar, sobra 1
  assert.equal(motivoParaBloquear({ ...base, papelAtual: 'admin', novoPapel: null }), null);
  assert.ok(motivoParaBloquear({ ...base, papelAtual: 'admin', novoPapel: 'gerente', totalAdmins: 1 }));
  assert.ok(motivoParaBloquear({ ...base, alvo: 'a@x.com', papelAtual: 'admin', novoPapel: 'varejo' }));
  assert.ok(motivoParaBloquear({ ...base, alvo: 'a@x.com', papelAtual: 'admin', novoPapel: null }));
  // só a senha (papel igual) sempre pode, até a própria
  assert.equal(motivoParaBloquear({ ...base, alvo: 'a@x.com', papelAtual: 'admin', novoPapel: 'admin', totalAdmins: 1 }), null);
});

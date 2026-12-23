import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chaveServidorSupabase } from './db.js';

test('prefere a secret key nova à service_role legada', () => {
  assert.equal(
    chaveServidorSupabase({ SUPABASE_SECRET_KEY: 'sb_secret_x', SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legado' }),
    'sb_secret_x',
  );
});

test('cai para a service_role legada quando a secret key não existe', () => {
  assert.equal(chaveServidorSupabase({ SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legado' }), 'eyJ.legado');
  assert.equal(chaveServidorSupabase({ SUPABASE_SECRET_KEY: '  ', SUPABASE_SERVICE_ROLE_KEY: 'eyJ.legado' }), 'eyJ.legado');
});

test('sem nenhuma chave devolve null', () => {
  assert.equal(chaveServidorSupabase({}), null);
});

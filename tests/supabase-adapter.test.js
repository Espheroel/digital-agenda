import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getPublicConfig, loadConfig } from '../src/config/env.js';
import { createServerSupabaseClient } from '../src/supabase/client.js';

describe('Supabase config & secret isolation', () => {
  it('never exposes SUPABASE_SECRET_KEY or DATABASE_URL in getPublicConfig()', () => {
    const config = loadConfig({
      DB_PROVIDER: 'supabase',
      SUPABASE_URL: 'https://mjumodkcxswmfarfoylx.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo',
      SUPABASE_SECRET_KEY: 'sb_secret_MUST_NEVER_LEAK',
      DATABASE_URL: 'postgresql://postgres:SUPER_SECRET_PW@db.example.com:5432/postgres',
    });

    const publicJson = JSON.stringify(getPublicConfig(config));
    assert.ok(!publicJson.includes('sb_secret_MUST_NEVER_LEAK'));
    assert.ok(!publicJson.includes('SUPER_SECRET_PW'));
    assert.ok(!publicJson.includes('databaseUrl'));
    assert.equal(getPublicConfig(config).dbProvider, 'supabase');
    assert.equal(getPublicConfig(config).supabaseConfigured, true);
  });

  it('throws clear error when server Supabase client lacks SUPABASE_SECRET_KEY', () => {
    const config = loadConfig({
      DB_PROVIDER: 'supabase',
      SUPABASE_URL: 'https://mjumodkcxswmfarfoylx.supabase.co',
      SUPABASE_SECRET_KEY: '',
    });
    assert.throws(() => createServerSupabaseClient(config), /SUPABASE_SECRET_KEY/);
  });
});

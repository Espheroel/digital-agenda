import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, PROJECT_ROOT } from '../src/config/env.js';
import { buildSessionCookie, shouldUseSecureCookie } from '../src/auth-db/auth.js';
import { createDriveService } from '../src/drive-service/index.js';

describe('Vercel production readiness (env, cookies, limits, stateless OAuth)', () => {
  it('infers HTTPS base URL, redirect URI, Secure cookies, and 4 MB upload cap on Vercel', () => {
    const config = loadConfig({
      VERCEL: '1',
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'dijital-ajanda.vercel.app',
      APP_BASE_URL: '',
      GOOGLE_REDIRECT_URI: '',
      GOOGLE_OAUTH_REDIRECT_URI: '',
      MAX_UPLOAD_MB: '25',
      DB_PROVIDER: '',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test_only',
    });

    assert.equal(config.isVercel, true);
    assert.equal(config.isProduction, true);
    assert.equal(config.appBaseUrl, 'https://dijital-ajanda.vercel.app');
    assert.equal(config.drive.oauthRedirectUri, 'https://dijital-ajanda.vercel.app/api/auth/callback');
    assert.equal(config.maxUploadMb, 4);
    assert.equal(config.dbProvider, 'supabase');
    assert.equal(shouldUseSecureCookie(config), true);

    const cookie = buildSessionCookie('tok_test_123', config);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Secure/);
  });

  it('verifies HMAC-signed OAuth state across separate serverless instances', async () => {
    const sharedEnv = {
      VERCEL: '1',
      DB_PROVIDER: 'sqlite',
      DB_PATH: ':memory:',
      SESSION_SECRET: 's'.repeat(64),
      GOOGLE_CLIENT_ID: '1234567890-stateless.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-stateless_secret_value',
      GOOGLE_REDIRECT_URI: 'https://dijital-ajanda.vercel.app/api/auth/callback',
    };
    const fetchFn = async (url) => {
      if (String(url) === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({
            access_token: 'ya29.stateless_access',
            refresh_token: '1//0g_stateless_refresh',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ user: { emailAddress: 'ekip@example.com', displayName: 'Ekip' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    // Instance A starts OAuth flow
    const serviceA = createDriveService({ config: loadConfig(sharedEnv), fetchFn });
    const { state } = serviceA.startOAuthFlow({ id: 'usr_1' });

    // Instance B (fresh serverless cold start, empty in-memory Map) completes OAuth flow
    const serviceB = createDriveService({ config: loadConfig(sharedEnv), fetchFn });
    const result = await serviceB.completeOAuthFlow({
      code: 'auth_code_cross_instance',
      state,
      user: { id: 'usr_1', name: 'Ekip' },
    });

    assert.equal(result.connected, true);
    assert.equal(result.connectedEmail, 'ekip@example.com');
  });

  it('ships valid vercel.json with Fluid Compute, outputDirectory, and UI file inclusion', () => {
    const raw = fs.readFileSync(path.join(PROJECT_ROOT, 'vercel.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(parsed.fluid, true);
    assert.equal(parsed.outputDirectory, 'dist/ui');
    assert.equal(parsed.functions['api/index.js'].includeFiles, 'src/ui/**');
    assert.equal(parsed.rewrites[0].source, '/api/(.*)');
    assert.equal(parsed.rewrites[0].destination, '/api/index.js');
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'api', 'index.js')));
  });
});

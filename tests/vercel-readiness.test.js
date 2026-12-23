import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, PROJECT_ROOT } from '../src/config/env.js';
import { buildSessionCookie, shouldUseSecureCookie } from '../src/auth-db/auth.js';
import { createDriveService } from '../src/drive-service/index.js';

describe('Vercel production readiness (env, cookies, limits, stateless OAuth)', () => {
  it('infers HTTPS base URL, redirect URI, Secure cookies, and unlimited chunked upload on Vercel', () => {
    const config = loadConfig({
      VERCEL: '1',
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'dijital-ajanda.vercel.app',
      APP_BASE_URL: '',
      GOOGLE_REDIRECT_URI: '',
      GOOGLE_OAUTH_REDIRECT_URI: '',
      MAX_UPLOAD_MB: '',
      DB_PROVIDER: '',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test_only',
    });

    assert.equal(config.isVercel, true);
    assert.equal(config.isProduction, true);
    assert.equal(config.appBaseUrl, 'https://dijital-ajanda.vercel.app');
    assert.equal(config.drive.oauthRedirectUri, 'https://dijital-ajanda.vercel.app/api/auth/callback');
    assert.equal(config.maxUploadMb, 0);
    assert.equal(config.maxUploadBytes, Number.POSITIVE_INFINITY);
    assert.equal(config.dbProvider, 'supabase');
    assert.equal(shouldUseSecureCookie(config), true);

    const cookie = buildSessionCookie('tok_test_123', config);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Secure/);
  });

  it('supports stateless multi-chunk resumable upload larger than 4 MB without size cap', async () => {
    const sharedEnv = {
      VERCEL: '1',
      DB_PROVIDER: 'sqlite',
      DB_PATH: ':memory:',
      DRIVE_MODE: 'live',
      MAX_UPLOAD_MB: '0',
      SESSION_SECRET: 'u'.repeat(64),
      GOOGLE_CLIENT_ID: '1234567890-resumable.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-resumable_secret_val',
      GOOGLE_REFRESH_TOKEN: '1//0g_resumable_refresh',
      GOOGLE_REDIRECT_URI: 'https://dijital-ajanda.vercel.app/api/auth/callback',
    };

    const receivedRanges = [];
    const fetchFn = async (url, init = {}) => {
      const sUrl = String(url);
      if (sUrl === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ya29.res_tok', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (sUrl.includes('uploadType=resumable')) {
        return new Response(null, {
          status: 200,
          headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=abc123' },
        });
      }
      if (sUrl.includes('upload_id=abc123')) {
        const range = init.headers['Content-Range'];
        receivedRanges.push(range);
        if (receivedRanges.length === 1) {
          return new Response(null, { status: 308 });
        }
        return new Response(
          JSON.stringify({
            id: 'drv_big_file_1',
            name: 'buyuk-video-sunum_v1.pdf',
            mimeType: 'application/pdf',
            size: String(5 * 1024 * 1024),
            parents: ['folder_live_1'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${sUrl}`);
    };

    const project = { id: 'prj_1', drive_folder_id: 'folder_live_1' };
    const totalSize = 5 * 1024 * 1024; // 5 MB (> Vercel 4.5 MB limit)

    // Instance A initializes upload
    const serviceA = createDriveService({ config: loadConfig(sharedEnv), fetchFn });
    const initRes = await serviceA.initChunkedProjectUpload({
      project,
      actor: { id: 'usr_1', name: 'Umut' },
      originalName: 'Büyük Video Sunum.pdf',
      mimeType: 'application/pdf',
      totalSize,
      note: 'Parçalı test',
    });
    assert.ok(initRes.uploadToken);
    assert.equal(initRes.chunkSize, 3 * 1024 * 1024);

    // Instance B (separate serverless instance) sends chunk 1 (3 MB) and chunk 2 (2 MB)
    const serviceB = createDriveService({ config: loadConfig(sharedEnv), fetchFn });
    const c1 = await serviceB.uploadChunkedProjectFile({
      uploadToken: initRes.uploadToken,
      chunkBuffer: Buffer.alloc(3 * 1024 * 1024, 1),
      start: 0,
      end: 3 * 1024 * 1024 - 1,
      totalSize,
      actor: { id: 'usr_1', name: 'Umut' },
    });
    assert.equal(c1.completed, false);

    const c2 = await serviceB.uploadChunkedProjectFile({
      uploadToken: initRes.uploadToken,
      chunkBuffer: Buffer.alloc(2 * 1024 * 1024, 2),
      start: 3 * 1024 * 1024,
      end: totalSize - 1,
      totalSize,
      actor: { id: 'usr_1', name: 'Umut' },
    });
    assert.equal(c2.completed, true);
    assert.equal(c2.file.id, 'drv_big_file_1');
    assert.deepEqual(receivedRanges, [
      `bytes 0-${3 * 1024 * 1024 - 1}/${totalSize}`,
      `bytes ${3 * 1024 * 1024}-${totalSize - 1}/${totalSize}`,
    ]);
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

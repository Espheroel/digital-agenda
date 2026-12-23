import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOAuthDriveAuth } from '../src/drive-service/auth.js';
import { DRIVE_ERROR_CODES, DriveError } from '../src/drive-service/errors.js';
import { createGoogleDriveClient } from '../src/drive-service/googleDriveClient.js';
import { loadConfig } from '../src/config/env.js';
import { seedDatabase } from '../src/auth-db/seed.js';
import { createApp } from '../src/server/app.js';

const SECRET_CLIENT = 'GOCSPX-TOP_SECRET_VALUE_999';
const SECRET_REFRESH = '1//0gREFRESH_TOKEN_SECRET_888';

describe('Google OAuth 2.0 backend drive auth', () => {
  it('reports unconfigured safely when credentials are missing', async () => {
    const auth = createOAuthDriveAuth({ mode: 'live' });
    const summary = auth.getSafeSummary();
    assert.equal(summary.configured, false);
    assert.equal(summary.authType, 'oauth2');
    assert.equal(summary.oauthClientConfigured, false);
    assert.equal(summary.hasRefreshToken, false);

    await assert.rejects(
      () => auth.getAccessToken(),
      (err) => err instanceof DriveError && err.code === DRIVE_ERROR_CODES.DRIVE_NOT_CONFIGURED
    );
  });

  it('exchanges refresh_token for access_token, caches it, and never leaks secrets', async () => {
    let calls = 0;
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: SECRET_CLIENT,
        oauthRefreshToken: SECRET_REFRESH,
        oauthRedirectUri: 'http://127.0.0.1:3000/api/drive/oauth/callback',
      },
      {
        fetchFn: async (url, init) => {
          calls += 1;
          assert.equal(url, 'https://oauth2.googleapis.com/token');
          assert.match(init.body, /grant_type=refresh_token/);
          assert.match(init.body, /refresh_token=1%2F%2F0gREFRESH_TOKEN_SECRET_888/);
          return new Response(
            JSON.stringify({ access_token: `tok_${calls}`, expires_in: 3600 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );

    const t1 = await auth.getAccessToken();
    const t2 = await auth.getAccessToken();
    assert.equal(t1, 'tok_1');
    assert.equal(t2, 'tok_1');
    assert.equal(calls, 1);

    auth.invalidateAccessToken();
    const t3 = await auth.getAccessToken();
    assert.equal(t3, 'tok_2');
    assert.equal(calls, 2);

    const serialized = JSON.stringify(auth.getSafeSummary());
    assert.ok(!serialized.includes(SECRET_CLIENT));
    assert.ok(!serialized.includes(SECRET_REFRESH));
    assert.ok(!serialized.includes('tok_2'));
    assert.equal(auth.getSafeSummary().configured, true);
  });

  it('maps invalid_grant to non-retryable DRIVE_AUTH_FAILED', async () => {
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: SECRET_CLIENT,
        oauthRefreshToken: 'expired-token',
      },
      {
        fetchFn: async () =>
          new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token expired' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }),
      }
    );

    await assert.rejects(
      () => auth.getAccessToken(),
      (err) => err instanceof DriveError && err.code === DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED
    );
  });

  it('supports authorization_code exchange and user session access_token', async () => {
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: SECRET_CLIENT,
        oauthRedirectUri: 'http://127.0.0.1:3000/api/drive/oauth/callback',
      },
      {
        fetchFn: async (_url, init) => {
          assert.match(init.body, /grant_type=authorization_code/);
          return new Response(
            JSON.stringify({
              access_token: 'session_tok_abc',
              refresh_token: 'runtime_refresh_xyz',
              expires_in: 3600,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );

    const authUrl = auth.buildAuthorizationUrl({ state: 'csrf-123' });
    assert.match(authUrl, /access_type=offline/);
    assert.match(authUrl, /prompt=consent/);
    assert.match(authUrl, /state=csrf-123/);

    const exchanged = await auth.exchangeAuthorizationCode('auth-code-1', { userId: 'usr_ayse' });
    assert.equal(exchanged.connected, true);
    assert.equal(exchanged.receivedRefreshToken, true);

    assert.equal(await auth.getAccessToken({ userId: 'usr_ayse' }), 'session_tok_abc');
    assert.equal(await auth.getAccessToken({ sessionAccessToken: 'override_tok' }), 'override_tok');

    const serialized = JSON.stringify(auth.getSafeSummary({ userId: 'usr_ayse' }));
    assert.ok(!serialized.includes('session_tok_abc'));
    assert.ok(!serialized.includes('runtime_refresh_xyz'));
    assert.ok(!serialized.includes(SECRET_CLIENT));
  });

  it('retries Drive API request once after refreshing token on HTTP 401', async () => {
    let tokenCalls = 0;
    let driveCalls = 0;
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: SECRET_CLIENT,
        oauthRefreshToken: SECRET_REFRESH,
      },
      {
        fetchFn: async () => {
          tokenCalls += 1;
          return new Response(
            JSON.stringify({ access_token: `tok_${tokenCalls}`, expires_in: 3600 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );

    const client = createGoogleDriveClient({ supportsAllDrives: true }, auth, {
      fetchFn: async (_url, init) => {
        driveCalls += 1;
        if (driveCalls === 1) {
          assert.equal(init.headers.Authorization, 'Bearer tok_1');
          return new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        assert.equal(init.headers.Authorization, 'Bearer tok_2');
        return new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const files = await client.listFiles('folder_abc');
    assert.deepEqual(files, []);
    assert.equal(tokenCalls, 2);
    assert.equal(driveCalls, 2);
  });
});

describe('End-to-end /api/auth/login -> /api/auth/callback -> /api/drive/files', () => {
  it('completes OAuth login, persists tokens to SQLite, and lists DRIVE_ROOT_FOLDER_ID live', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-oauth-e2e-'));
    const ROOT_FOLDER = 'OR1Naas-TEmAIKUd7CJ9nZ1ht2kI--kN0HK';
    const CLIENT_ID = '523225230756-testclient.apps.googleusercontent.com';
    const REDIRECT_URI = 'http://127.0.0.1:3000/api/auth/callback';
    const ACCESS_TOK = 'ya29.e2e_access_token_secret';
    const REFRESH_TOK = '1//0g_e2e_refresh_token_secret';

    const config = loadConfig({
      NODE_ENV: 'test',
      DB_PROVIDER: 'sqlite',
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: ':memory:',
      SEED_DEMO_DATA: 'true',
      DRIVE_MODE: 'mock', // Must automatically switch to live once callback saves tokens!
      DRIVE_MOCK_STORAGE_DIR: path.join(tmpDir, 'mock-drive'),
      GOOGLE_CLIENT_ID: CLIENT_ID,
      GOOGLE_CLIENT_SECRET: SECRET_CLIENT,
      GOOGLE_REDIRECT_URI: REDIRECT_URI,
      GOOGLE_REFRESH_TOKEN: '',
      DRIVE_ROOT_FOLDER_ID: ROOT_FOLDER,
    });

    const seenDriveUrls = [];
    const fetchFnOverride = async (url, init = {}) => {
      const sUrl = String(url);
      if (sUrl === 'https://oauth2.googleapis.com/token') {
        assert.match(init.body, /grant_type=authorization_code/);
        assert.match(init.body, /code=test_auth_code_123/);
        assert.match(init.body, /redirect_uri=http%3A%2F%2F127\.0\.0\.1%3A3000%2Fapi%2Fauth%2Fcallback/);
        return new Response(
          JSON.stringify({
            access_token: ACCESS_TOK,
            refresh_token: REFRESH_TOK,
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (sUrl.includes('/drive/v3/about')) {
        assert.equal(init.headers?.Authorization, `Bearer ${ACCESS_TOK}`);
        return new Response(
          JSON.stringify({
            user: { emailAddress: 'ayse@ekip.local', displayName: 'Ayşe Yılmaz' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (sUrl.includes('/drive/v3/files')) {
        seenDriveUrls.push(sUrl);
        assert.equal(init.headers?.Authorization, `Bearer ${ACCESS_TOK}`);
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'gdrive_file_001',
                name: 'ekip-plani_v1.pdf',
                mimeType: 'application/pdf',
                size: '2048',
                modifiedTime: '2026-12-21T19:00:00.000Z',
                parents: [ROOT_FOLDER],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL in test: ${sUrl}`);
    };

    const app = createApp({ config, fetchFnOverride });
    await seedDatabase(app.authDb);
    const addr = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. GET /api/auth/login -> 302 redirect to Google OAuth consent screen
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
      assert.equal(loginRes.status, 302);
      const location = loginRes.headers.get('location');
      assert.ok(location && location.startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
      const locUrl = new URL(location);
      assert.equal(locUrl.searchParams.get('client_id'), CLIENT_ID);
      assert.equal(locUrl.searchParams.get('redirect_uri'), REDIRECT_URI);
      assert.equal(locUrl.searchParams.get('access_type'), 'offline');
      assert.equal(locUrl.searchParams.get('prompt'), 'consent');
      const state = locUrl.searchParams.get('state');
      const stateCookie = loginRes.headers.get('set-cookie').split(';')[0];
      assert.ok(state && stateCookie.startsWith('ajanda_oauth_state='));

      // 2. GET /api/auth/callback -> exchanges code, persists tokens, issues session cookie
      const cbRes = await fetch(
        `${baseUrl}/api/auth/callback?code=test_auth_code_123&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      );
      assert.equal(cbRes.status, 200);
      const cbHtml = await cbRes.text();
      assert.match(cbHtml, /ayse@ekip\.local/);
      assert.ok(!cbHtml.includes(ACCESS_TOK));
      assert.ok(!cbHtml.includes(REFRESH_TOK));

      const setCookies = cbRes.headers.getSetCookie ? cbRes.headers.getSetCookie() : [cbRes.headers.get('set-cookie')];
      const sessionCookie = setCookies.find((c) => c && c.startsWith('ajanda_session='));
      assert.ok(sessionCookie, 'Callback should issue ajanda_session cookie');
      const authHeaders = { Cookie: sessionCookie.split(';')[0] };

      // 3. Verify tokens persisted in SQLite oauth_tokens (and NOT leaked in /api/drive/status)
      const persisted = app.authDb.oauthTokens.get('google_drive');
      assert.equal(persisted.refreshToken, REFRESH_TOK);
      assert.equal(persisted.connectedEmail, 'ayse@ekip.local');

      const statusText = await (await fetch(`${baseUrl}/api/drive/status`, { headers: authHeaders })).text();
      assert.ok(!statusText.includes(ACCESS_TOK));
      assert.ok(!statusText.includes(REFRESH_TOK));
      assert.ok(!statusText.includes(SECRET_CLIENT));
      const { status } = JSON.parse(statusText);
      assert.equal(status.mode, 'live');
      assert.equal(status.configured, true);
      assert.equal(status.hasPersistedToken, true);
      assert.equal(status.connectedEmail, 'ayse@ekip.local');

      // 4. GET /api/drive/files (no projectId) lists DRIVE_ROOT_FOLDER_ID from live Drive API v3
      const filesRes = await fetch(`${baseUrl}/api/drive/files`, { headers: authHeaders });
      assert.equal(filesRes.status, 200);
      const filesBody = await filesRes.json();
      assert.equal(filesBody.mode, 'live');
      assert.equal(filesBody.driveFolderId, ROOT_FOLDER);
      assert.equal(filesBody.files.length, 1);
      assert.equal(filesBody.files[0].name, 'ekip-plani_v1.pdf');
      assert.equal(seenDriveUrls.length, 1);
      assert.match(decodeURIComponent(seenDriveUrls[0]), new RegExp(ROOT_FOLDER));

      // 5. Mismatched folderId must still return 403
      const mismatchRes = await fetch(`${baseUrl}/api/drive/files?folderId=wrong-folder-id`, {
        headers: authHeaders,
      });
      assert.equal(mismatchRes.status, 403);

      // 6. activity_logs records oauth_connect and list
      const logs = app.authDb.activityLogs.list({ limit: 20 });
      const actions = new Set(logs.map((l) => l.action));
      assert.ok(actions.has('oauth_connect'));
      assert.ok(actions.has('list'));
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('OAuth client_secret_post & diagnostics', () => {
  it('sends client_id and client_secret via application/x-www-form-urlencoded (client_secret_post)', async () => {
    let seenHeaders = null;
    let seenBody = '';
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: 'GOCSPX-valid_secret_test',
        oauthRedirectUri: 'http://127.0.0.1:3000/api/auth/callback',
      },
      {
        fetchFn: async (url, init) => {
          if (String(url) === 'https://oauth2.googleapis.com/token') {
            seenHeaders = init.headers;
            seenBody = init.body;
            return new Response(JSON.stringify({ access_token: 'ok_tok', expires_in: 3600 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ email: 'test@ekip.local', scope: 'https://www.googleapis.com/auth/drive' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }
    );

    await auth.exchangeAuthorizationCode('sample-code');
    assert.equal(seenHeaders['Content-Type'], 'application/x-www-form-urlencoded');
    assert.equal(seenHeaders.Accept, 'application/json');
    const parsed = new URLSearchParams(seenBody);
    assert.equal(parsed.get('client_id'), '1234567890-abcdef.apps.googleusercontent.com');
    assert.equal(parsed.get('client_secret'), 'GOCSPX-valid_secret_test');
    assert.equal(parsed.get('grant_type'), 'authorization_code');
  });

  it('reports explicit missing env keys without crashing', async () => {
    const auth = createOAuthDriveAuth({ mode: 'live' });
    await assert.rejects(
      () => auth.getAccessToken(),
      (err) => {
        assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_NOT_CONFIGURED);
        assert.ok(err.details.missingEnvKeys.includes('GOOGLE_CLIENT_ID'));
        assert.ok(err.details.missingEnvKeys.includes('GOOGLE_CLIENT_SECRET'));
        assert.ok(err.details.missingEnvKeys.includes('GOOGLE_REFRESH_TOKEN'));
        return true;
      }
    );
  });

  it('flags malformed GOOGLE_CLIENT_SECRET prefix on invalid_client without leaking secret', async () => {
    const malformed = 'BGOCSPX-should_not_appear_in_error';
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: malformed,
        oauthRedirectUri: 'http://127.0.0.1:3000/api/auth/callback',
      },
      {
        fetchFn: async () =>
          new Response(JSON.stringify({ error: 'invalid_client', error_description: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
      }
    );

    await assert.rejects(
      () => auth.exchangeAuthorizationCode('sample-code'),
      (err) => {
        assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED);
        assert.equal(err.googleReason, 'invalid_client');
        assert.ok(!err.userMessage.includes(malformed), 'Must never leak secret value');
        assert.ok(err.details.formatWarnings.some((w) => w.includes('GOCSPX-')));
        return true;
      }
    );
  });
});

describe('Drive flags and 403 OAuth diagnostics', () => {
  it('sends supportsAllDrives=true and includeItemsFromAllDrives=true on Drive API v3 calls', async () => {
    const seenUrls = [];
    const auth = createOAuthDriveAuth(
      {
        mode: 'live',
        oauthClientId: '1234567890-abcdef.apps.googleusercontent.com',
        oauthClientSecret: 'GOCSPX-valid_secret_test',
        oauthRefreshToken: '1//0g_ref',
      },
      {
        fetchFn: async () =>
          new Response(JSON.stringify({ access_token: 'tok_flags', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      }
    );

    const client = createGoogleDriveClient({ supportsAllDrives: true }, auth, {
      fetchFn: async (url) => {
        seenUrls.push(String(url));
        return new Response(JSON.stringify({ id: 'f1', name: 'a_v1.txt', files: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    await client.listFiles('folder_shared_1');
    await client.getFileMetadata('f1');
    await client.uploadNewFile({ folderId: 'folder_shared_1', fileName: 'a_v1.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
    await client.updateFileMetadata({ fileId: 'f1', name: 'b_v1.txt' });
    await client.updateExistingFile({ fileId: 'f1', fileName: 'b_v2.txt', mimeType: 'text/plain', buffer: Buffer.from('hi2') });
    await client.downloadFile('f1');

    assert.match(seenUrls[0], /supportsAllDrives=true/);
    assert.match(seenUrls[0], /includeItemsFromAllDrives=true/);
    for (const u of seenUrls.slice(1)) {
      assert.match(u, /supportsAllDrives=true/, `Missing supportsAllDrives on ${u}`);
    }
  });

  it('logs connectedEmail, grantedScopes, and driveFlags on 403 error without leaking tokens', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-diag-403-'));
    const SECRET_ACCESS = 'ya29.diag_secret_token';
    const config = loadConfig({
      NODE_ENV: 'test',
      DB_PROVIDER: 'sqlite',
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: ':memory:',
      SEED_DEMO_DATA: 'true',
      DRIVE_MODE: 'live',
      DRIVE_MOCK_STORAGE_DIR: path.join(tmpDir, 'mock-drive'),
      GOOGLE_CLIENT_ID: '523225230756-diag.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-diag_secret_do_not_leak',
      GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3000/api/auth/callback',
      DRIVE_ROOT_FOLDER_ID: '1Naas-TEmAIKUd7CJ9nZ1ht2kI--kN0HK',
      DRIVE_MAX_RETRIES: '0',
    });

    const fetchFnOverride = async (url) => {
      const sUrl = String(url);
      if (sUrl.includes('oauth2.googleapis.com/tokeninfo')) {
        return new Response(
          JSON.stringify({ email: 'owner@ekip.local', scope: 'https://www.googleapis.com/auth/drive' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (sUrl.includes('/drive/v3/files')) {
        return new Response(
          JSON.stringify({
            error: {
              errors: [{ reason: 'accessNotConfigured' }],
              message: 'Google Drive API has not been used in project 523225230756 before or it is disabled.',
            },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${sUrl}`);
    };

    const app = createApp({ config, fetchFnOverride });
    seedDatabase(app.authDb);
    app.authDb.oauthTokens.save({
      provider: 'google_drive',
      accessToken: SECRET_ACCESS,
      refreshToken: '1//0g_diag_refresh_secret',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    const addr = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ayse@ekip.local', password: 'ekip1234' }),
      });
      const cookie = loginRes.headers.get('set-cookie').split(';')[0];

      const errRes = await fetch(`${baseUrl}/api/drive/files`, { headers: { Cookie: cookie } });
      assert.equal(errRes.status, 403);
      const errText = await errRes.text();
      assert.ok(!errText.includes(SECRET_ACCESS));
      assert.ok(!errText.includes('GOCSPX-diag_secret_do_not_leak'));
      const errBody = JSON.parse(errText);
      assert.equal(errBody.error.code, DRIVE_ERROR_CODES.DRIVE_API_NOT_ENABLED);
      assert.equal(errBody.error.googleReason, 'accessNotConfigured');
      assert.equal(errBody.error.oauthContext.connectedEmail, 'owner@ekip.local');
      assert.equal(errBody.error.oauthContext.grantedScopes, 'https://www.googleapis.com/auth/drive');
      assert.equal(errBody.error.driveFlags.supportsAllDrives, true);
      assert.equal(errBody.error.driveFlags.includeItemsFromAllDrives, true);

      const errorLog = app.authDb.activityLogs.list({ action: 'drive_error', limit: 1 })[0];
      assert.ok(errorLog);
      assert.equal(errorLog.meta.connectedEmail, 'owner@ekip.local');
      assert.equal(errorLog.meta.grantedScopes, 'https://www.googleapis.com/auth/drive');
      assert.equal(errorLog.meta.supportsAllDrives, true);
      assert.equal(errorLog.meta.includeItemsFromAllDrives, true);
      assert.equal(errorLog.meta.folderId, '1Naas-TEmAIKUd7CJ9nZ1ht2kI--kN0HK');
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('OAuth security hardening (CSRF, encryption at rest, Secure cookies)', () => {
  it('rejects /api/auth/callback when ajanda_oauth_state cookie is missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-csrf-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      DB_PROVIDER: 'sqlite',
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: ':memory:',
      DRIVE_MOCK_STORAGE_DIR: path.join(tmpDir, 'mock-drive'),
      GOOGLE_CLIENT_ID: '523225230756-csrf.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-csrf_secret',
      GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3000/api/auth/callback',
    });
    const app = createApp({ config });
    const addr = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
      const locUrl = new URL(loginRes.headers.get('location'));
      const state = locUrl.searchParams.get('state');

      // Missing state cookie must fail with 400
      const cbRes = await fetch(
        `${baseUrl}/api/auth/callback?code=fake&state=${encodeURIComponent(state)}`
      );
      assert.equal(cbRes.status, 400);
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('encrypts oauth_tokens at rest in SQLite and avoids auto-session when email is unresolved', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-enc-'));
    const RAW_ACCESS = 'ya29.plaintext_must_not_appear_in_sqlite';
    const RAW_REFRESH = '1//0g_plaintext_must_not_appear_in_sqlite';
    const config = loadConfig({
      NODE_ENV: 'production',
      DB_PROVIDER: 'sqlite',
      APP_BASE_URL: 'https://ajanda.example.com',
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: ':memory:',
      SESSION_SECRET: 'a'.repeat(64),
      DRIVE_MOCK_STORAGE_DIR: path.join(tmpDir, 'mock-drive'),
      GOOGLE_CLIENT_ID: '523225230756-enc.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-enc_secret',
      GOOGLE_REDIRECT_URI: 'https://ajanda.example.com/api/auth/callback',
    });

    const fetchFnOverride = async (url) => {
      const sUrl = String(url);
      if (sUrl === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({ access_token: RAW_ACCESS, refresh_token: RAW_REFRESH, expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      // Return empty email so auto-session fallback MUST NOT happen
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const app = createApp({ config, fetchFnOverride });
    await seedDatabase(app.authDb);
    const addr = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
      const stateCookieFull = loginRes.headers.get('set-cookie');
      assert.match(stateCookieFull, /;\s*Secure/i, 'Production HTTPS state cookie must be Secure');
      const stateCookie = stateCookieFull.split(';')[0];
      const state = new URL(loginRes.headers.get('location')).searchParams.get('state');

      const cbRes = await fetch(
        `${baseUrl}/api/auth/callback?code=fake&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      );
      assert.equal(cbRes.status, 200);
      const setCookies = cbRes.headers.getSetCookie ? cbRes.headers.getSetCookie() : [cbRes.headers.get('set-cookie')];
      assert.ok(
        !setCookies.some((c) => c && c.startsWith('ajanda_session=')),
        'Must not auto-issue session for existingUsers[0] when connectedEmail is unresolved'
      );

      // Verify raw SQLite row is AES-256-GCM encrypted
      const rawRow = app.authDb.db
        .prepare('SELECT access_token, refresh_token FROM oauth_tokens WHERE provider = ?')
        .get('google_drive');
      assert.ok(rawRow.access_token.startsWith('enc:v1:'));
      assert.ok(rawRow.refresh_token.startsWith('enc:v1:'));
      assert.ok(!rawRow.access_token.includes(RAW_ACCESS));
      assert.ok(!rawRow.refresh_token.includes(RAW_REFRESH));

      // Verify repository decrypts transparently
      const decrypted = app.authDb.oauthTokens.get('google_drive');
      assert.equal(decrypted.accessToken, RAW_ACCESS);
      assert.equal(decrypted.refreshToken, RAW_REFRESH);
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

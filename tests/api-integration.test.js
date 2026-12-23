import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config/env.js';
import { runMigrations } from '../src/auth-db/migrations.js';
import { seedDatabase } from '../src/auth-db/seed.js';
import { createApp } from '../src/server/app.js';

const FAKE_SECRET = 'GOCSPX_SUPER_SECRET_OAUTH_CLIENT_SECRET_DO_NOT_LEAK';
const FAKE_REFRESH = '1//0gSUPER_SECRET_REFRESH_TOKEN_DO_NOT_LEAK';
const activeCleanups = [];

async function startTestApp(envOverrides = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    DB_PROVIDER: 'sqlite',
    PORT: '0',
    HOST: '127.0.0.1',
    DB_PATH: ':memory:',
    SESSION_SECRET: 'test-session-secret-1234567890',
    SEED_DEMO_DATA: 'true',
    MAX_UPLOAD_MB: '1',
    DRIVE_MODE: 'mock',
    DRIVE_MOCK_STORAGE_DIR: path.join(tmpDir, 'mock-drive'),
    GOOGLE_OAUTH_CLIENT_ID: '1234567890-testclient.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: FAKE_SECRET,
    GOOGLE_OAUTH_REFRESH_TOKEN: FAKE_REFRESH,
    DRIVE_LIST_CACHE_TTL_MS: '5000',
    DRIVE_RATE_LIMIT_PER_MIN: '60',
    ...envOverrides,
  });

  const app = createApp({ config });
  await seedDatabase(app.authDb);
  const addr = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  activeCleanups.push(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  return { app, baseUrl };
}

function extractCookie(res) {
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'Set-Cookie header should be present');
  return setCookie.split(';')[0];
}

afterEach(async () => {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    await fn();
  }
});

describe('Database canonical migrations', () => {
  it('upgrades legacy turn-1 schema and statuses without data loss', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, role TEXT, avatar_color TEXT, password_hash TEXT, created_at TEXT);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT, description TEXT, drive_folder_id TEXT, created_by TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE ideas (id TEXT PRIMARY KEY, project_id TEXT, title TEXT, description TEXT, status TEXT, tags_json TEXT, author_id TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT, title TEXT, description TEXT, status TEXT, priority TEXT, assignee_id TEXT, due_date TEXT, created_by TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE activity_logs (id TEXT PRIMARY KEY, project_id TEXT, actor_id TEXT, actor_name TEXT, action TEXT, entity_type TEXT, entity_id TEXT, summary TEXT, metadata_json TEXT, created_at TEXT);
      INSERT INTO users VALUES ('u1','Ayşe','a@b.c','Lead','#000','hash','2026-01-01');
      INSERT INTO projects VALUES ('p1','Legacy','PLANLANDI','desc','fld_1','u1','2026-01-01','2026-01-01');
      INSERT INTO ideas VALUES ('i1','p1','Fikir','icerik','DEGERLENDIRILECEK','[]','u1','2026-01-01','2026-01-01');
      INSERT INTO tasks VALUES ('t1','p1','Gorev','detay','YAPILACAK','ORTA','u1','2026-02-01','u1','2026-01-01','2026-01-01');
      INSERT INTO activity_logs VALUES ('l1','p1','u1','Ayşe','DRIVE_FILE_UPLOADED','drive_file','f1','yuklendi','{"fileName":"a.pdf"}','2026-01-01');
    `);

    const applied = runMigrations(db);
    assert.ok(applied.includes('002_canonical_upgrade.sql'));

    assert.equal(db.prepare('SELECT status FROM projects WHERE id = ?').get('p1').status, 'idea');
    const idea = db.prepare('SELECT status, content, author_name FROM ideas WHERE id = ?').get('i1');
    assert.equal(idea.status, 'review');
    assert.equal(idea.content, 'icerik');
    assert.equal(idea.author_name, 'Ayşe');

    const task = db.prepare('SELECT status, assignee FROM tasks WHERE id = ?').get('t1');
    assert.equal(task.status, 'todo');
    assert.equal(task.assignee, 'Ayşe');

    const log = db.prepare('SELECT action, drive_file_id, meta FROM activity_logs WHERE id = ?').get('l1');
    assert.equal(log.action, 'upload');
    assert.equal(log.drive_file_id, 'f1');
    assert.equal(JSON.parse(log.meta).fileName, 'a.pdf');
    db.close();
  });
});

describe('API, SSE, Drive Proxy, and security integration', () => {
  it('enforces auth, folderId match, 413/415 limits, canonical CRUD, SSE, and activity_logs', async () => {
    const { baseUrl } = await startTestApp();

    // Unauthenticated rejected
    assert.equal((await fetch(`${baseUrl}/api/drive/files?projectId=prj_web_yenileme&folderId=mock-folder-web-yenileme`)).status, 401);

    // Login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ayse@ekip.local', password: 'ekip1234' }),
    });
    assert.equal(loginRes.status, 200);
    const authHeaders = { Cookie: extractCookie(loginRes) };

    // Secret leak check
    const statusText = await (await fetch(`${baseUrl}/api/drive/status`, { headers: authHeaders })).text();
    assert.ok(!statusText.includes(FAKE_SECRET));
    assert.ok(!statusText.includes(FAKE_REFRESH));
    assert.ok(!statusText.includes('oauthClientSecret'));
    assert.ok(!statusText.includes('oauthRefreshToken'));

    // SSE subscribe
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events/stream`, {
      headers: authHeaders,
      signal: sseAbort.signal,
    });
    assert.equal(sseRes.status, 200);
    const sseReader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';

    async function waitForSseEvent(targetEvent) {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        if (sseBuffer.includes(`event: ${targetEvent}`)) return;
        const { value, done } = await sseReader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
      throw new Error(`Timed out waiting for SSE event: ${targetEvent}`);
    }
    await waitForSseEvent('connected');

    // Create project (canonical status: active)
    const createProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Kanonsal Test Projesi',
        status: 'active',
        description: 'Uçtan uca test',
        drive_folder_id: 'mock-folder-canonical-01',
      }),
    });
    assert.equal(createProjRes.status, 201);
    const { project } = await createProjRes.json();
    assert.equal(project.status, 'active');
    assert.equal(project.drive_folder_id, 'mock-folder-canonical-01');

    // Idea create -> SSE -> approve
    const createIdeaRes = await fetch(`${baseUrl}/api/projects/${project.id}/ideas`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Anlık Bildirim',
        content: 'SSE ile tüm ekip görsün',
        author_name: 'Ayşe Yılmaz',
      }),
    });
    assert.equal(createIdeaRes.status, 201);
    const { idea } = await createIdeaRes.json();
    assert.equal(idea.status, 'review');
    assert.equal(idea.content, 'SSE ile tüm ekip görsün');
    await waitForSseEvent('idea:created');

    const approveRes = await fetch(`${baseUrl}/api/ideas/${idea.id}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approveRes.status, 200);
    assert.equal((await approveRes.json()).idea.status, 'approved');
    sseAbort.abort();
    sseReader.releaseLock();

    // Task create -> canonical status: todo -> doing -> done
    const createTaskRes = await fetch(`${baseUrl}/api/projects/${project.id}/tasks`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Drive entegrasyonu test',
        assignee: 'Mehmet Demir',
        due_date: '2026-12-30',
        status: 'todo',
      }),
    });
    assert.equal(createTaskRes.status, 201);
    const { task } = await createTaskRes.json();
    assert.equal(task.assignee, 'Mehmet Demir');
    assert.equal(task.status, 'todo');

    // Canonical GET /api/drive/files: folder mismatch must return 403
    const mismatchRes = await fetch(
      `${baseUrl}/api/drive/files?projectId=${project.id}&folderId=wrong-folder-id`,
      { headers: authHeaders }
    );
    assert.equal(mismatchRes.status, 403);

    // Canonical GET /api/drive/files: valid folder returns 200 + empty list
    const listRes = await fetch(
      `${baseUrl}/api/drive/files?projectId=${project.id}&folderId=${project.drive_folder_id}`,
      { headers: authHeaders }
    );
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.files.length, 0);
    assert.ok(listData.warning);

    // POST /api/drive/upload: disallowed MIME/ext -> 415
    const badMimeForm = new FormData();
    badMimeForm.append('projectId', project.id);
    badMimeForm.append('folderId', project.drive_folder_id);
    badMimeForm.append('actorName', 'Ayşe Yılmaz');
    badMimeForm.append('file', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'virus.exe');
    const badMimeRes = await fetch(`${baseUrl}/api/drive/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: badMimeForm,
    });
    assert.equal(badMimeRes.status, 415);

    // POST /api/drive/upload: oversized (>1MB in test config) -> 413
    const bigForm = new FormData();
    bigForm.append('projectId', project.id);
    bigForm.append('folderId', project.drive_folder_id);
    bigForm.append('actorName', 'Ayşe Yılmaz');
    bigForm.append('file', new Blob([Buffer.alloc(1024 * 1024 + 512, 65)], { type: 'text/plain' }), 'big.txt');
    const bigRes = await fetch(`${baseUrl}/api/drive/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: bigForm,
    });
    assert.equal(bigRes.status, 413);

    // POST /api/drive/upload: mismatched folderId -> 403
    const mismatchUpload = new FormData();
    mismatchUpload.append('projectId', project.id);
    mismatchUpload.append('folderId', 'wrong-folder');
    mismatchUpload.append('actorName', 'Ayşe Yılmaz');
    mismatchUpload.append('file', new Blob(['hello'], { type: 'text/plain' }), 'ok.txt');
    assert.equal(
      (await fetch(`${baseUrl}/api/drive/upload`, { method: 'POST', headers: authHeaders, body: mismatchUpload })).status,
      403
    );

    // POST /api/drive/upload: valid file -> 201
    const okUpload = new FormData();
    okUpload.append('projectId', project.id);
    okUpload.append('folderId', project.drive_folder_id);
    okUpload.append('actorName', 'Ayşe Yılmaz');
    okUpload.append('note', 'İlk versiyon');
    okUpload.append('file', new Blob(['v1 içerik'], { type: 'text/plain' }), 'Proje Özeti.txt');
    const uploadRes = await fetch(`${baseUrl}/api/drive/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: okUpload,
    });
    assert.equal(uploadRes.status, 201);
    const { file: v1 } = await uploadRes.json();
    assert.equal(v1.name, 'proje-ozeti_v1.txt');

    // PATCH /api/drive/files/:id (JSON metadata-only rename + note)
    const patchMetaRes = await fetch(`${baseUrl}/api/drive/files/${v1.id}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        folderId: project.drive_folder_id,
        actorName: 'Mehmet Demir',
        name: 'proje-ozeti-rev_v1.txt',
        note: 'İsim güncellendi',
      }),
    });
    assert.equal(patchMetaRes.status, 200);
    const { file: renamed } = await patchMetaRes.json();
    assert.equal(renamed.name, 'proje-ozeti-rev_v1.txt');
    assert.equal(renamed.note, 'İsim güncellendi');

    // PATCH /api/drive/files/:id (multipart content update -> _v2)
    const patchContentForm = new FormData();
    patchContentForm.append('projectId', project.id);
    patchContentForm.append('folderId', project.drive_folder_id);
    patchContentForm.append('actorName', 'Zeynep Kaya');
    patchContentForm.append('note', 'İçerik v2');
    patchContentForm.append('file', new Blob(['v2 içerik'], { type: 'text/plain' }), 'yeni.txt');
    const patchContentRes = await fetch(`${baseUrl}/api/drive/files/${v1.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: patchContentForm,
    });
    assert.equal(patchContentRes.status, 200);
    const { file: v2 } = await patchContentRes.json();
    assert.equal(v2.name, 'proje-ozeti-rev_v2.txt');

    // Verify canonical download proxy
    const dlRes = await fetch(
      `${baseUrl}/api/drive/files/${v1.id}/download?projectId=${project.id}&folderId=${project.drive_folder_id}`,
      { headers: authHeaders }
    );
    assert.equal(dlRes.status, 200);
    assert.equal(await dlRes.text(), 'v2 içerik');

    // Verify activity_logs recorded canonical actions: list, upload, update, idea_create
    const logsRes = await fetch(
      `${baseUrl}/api/activity-logs?projectId=${encodeURIComponent(project.id)}&limit=100`,
      { headers: authHeaders }
    );
    const { logs } = await logsRes.json();
    const actions = new Set(logs.map((l) => l.action));
    for (const required of ['list', 'upload', 'update', 'idea_create']) {
      assert.ok(actions.has(required), `Missing canonical activity_logs action: ${required}`);
    }
    const uploadLog = logs.find((l) => l.action === 'upload');
    assert.equal(uploadLog.drive_file_id, v1.id);
  });

  it('falls back gracefully to mock_fallback with warning when DRIVE_MODE=live lacks OAuth credentials', async () => {
    const { baseUrl } = await startTestApp({
      DRIVE_MODE: 'live',
      GOOGLE_OAUTH_CLIENT_ID: '',
      GOOGLE_OAUTH_CLIENT_SECRET: '',
      GOOGLE_OAUTH_REFRESH_TOKEN: '',
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ayse@ekip.local', password: 'ekip1234' }),
    });
    const authHeaders = { Cookie: extractCookie(loginRes) };

    const res = await fetch(
      `${baseUrl}/api/drive/files?projectId=prj_web_yenileme&folderId=mock-folder-web-yenileme`,
      { headers: authHeaders }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.mode, 'mock_fallback');
    assert.equal(body.configured, false);
    assert.ok(typeof body.warning === 'string' && body.warning.length > 10);
  });
});

describe('Security headers and invite-only registration', () => {
  it('sets CSP/X-Frame-Options/Referrer-Policy headers and enforces TEAM_INVITE_CODE', async () => {
    const { baseUrl } = await startTestApp({
      TEAM_INVITE_CODE: 'EKIP-GIZLI-2026',
    });

    const uiRes = await fetch(`${baseUrl}/`);
    assert.equal(uiRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(uiRes.headers.get('referrer-policy'), 'same-origin');
    assert.match(uiRes.headers.get('content-security-policy') || '', /default-src 'self'/);

    const deniedRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Yetkisiz Kişi',
        email: 'outsider@example.com',
        password: 'password123',
        inviteCode: 'WRONG',
      }),
    });
    assert.equal(deniedRes.status, 403);

    const okRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Yeni Üye',
        email: 'yeni@ekip.local',
        password: 'password123',
        inviteCode: 'EKIP-GIZLI-2026',
      }),
    });
    assert.equal(okRes.status, 201);
  });
});

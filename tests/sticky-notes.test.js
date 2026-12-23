import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { seedDatabase } from '../src/auth-db/seed.js';
import { createApp } from '../src/server/app.js';

const cleanups = [];

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

describe('Sticky Notes / Quick Ideas board API', () => {
  it('creates, pins, recolors, filters, and deletes sticky notes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-sticky-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      DB_PROVIDER: 'sqlite',
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: ':memory:',
      SEED_DEMO_DATA: 'true',
      DRIVE_MODE: 'mock',
      DRIVE_MOCK_STORAGE_DIR: path.join(tmpDir, 'mock-drive'),
    });
    const app = createApp({ config });
    await seedDatabase(app.authDb);
    const addr = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ayse@ekip.local', password: 'ekip1234' }),
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    // Create 2 sticky notes
    const n1Res = await fetch(`${baseUrl}/api/sticky-notes`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Lansman sloganı', content: 'Hızlı ve ortak çalışma', color: 'amber' }),
    });
    assert.equal(n1Res.status, 201);
    const { note: n1 } = await n1Res.json();

    const n2Res = await fetch(`${baseUrl}/api/sticky-notes`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Mobil bildirim testi yapalım', color: 'sky', pinned: true }),
    });
    assert.equal(n2Res.status, 201);
    const { note: n2 } = await n2Res.json();

    // Pinned note should appear first
    const listRes = await fetch(`${baseUrl}/api/sticky-notes`, { headers: { Cookie: cookie } });
    const { notes } = await listRes.json();
    assert.equal(notes.length, 2);
    assert.equal(notes[0].id, n2.id);
    assert.equal(notes[0].pinned, true);

    // Recolor n1 to rose & filter by color=rose
    const patchRes = await fetch(`${baseUrl}/api/sticky-notes/${n1.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ color: 'rose', pinned: true }),
    });
    assert.equal(patchRes.status, 200);
    const { note: updated } = await patchRes.json();
    assert.equal(updated.color, 'rose');
    assert.equal(updated.pinned, true);

    const roseList = await (
      await fetch(`${baseUrl}/api/sticky-notes?color=rose`, { headers: { Cookie: cookie } })
    ).json();
    assert.equal(roseList.notes.length, 1);
    assert.equal(roseList.notes[0].id, n1.id);

    // Delete n1
    const delRes = await fetch(`${baseUrl}/api/sticky-notes/${n1.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 200);
  });
});

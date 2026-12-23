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

describe('Phase 2 features (idea upvotes, convert-to-task, subtasks)', () => {
  it('toggles idea upvotes, converts idea to task, and manages task subtasks', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ajanda-p2-'));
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
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const projList = await (await fetch(`${baseUrl}/api/projects`, { headers: { Cookie: cookie } })).json();
    const projectId = projList.projects[0].id;

    // 1. Create idea and toggle upvote on/off
    const createIdeaRes = await fetch(`${baseUrl}/api/projects/${projectId}/ideas`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Otomatik haftalık özet', content: 'Pazartesi sabahı gönderilsin' }),
    });
    assert.equal(createIdeaRes.status, 201);
    const { idea } = await createIdeaRes.json();
    assert.equal(idea.voteCount, 0);

    const voteOnRes = await fetch(`${baseUrl}/api/ideas/${idea.id}/vote`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(voteOnRes.status, 200);
    const voteOn = await voteOnRes.json();
    assert.equal(voteOn.voted, true);
    assert.equal(voteOn.voteCount, 1);

    const voteOffRes = await fetch(`${baseUrl}/api/ideas/${idea.id}/vote`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    const voteOff = await voteOffRes.json();
    assert.equal(voteOff.voted, false);
    assert.equal(voteOff.voteCount, 0);

    // 2. Convert idea to task (also auto-approves idea)
    const convertRes = await fetch(`${baseUrl}/api/ideas/${idea.id}/convert-to-task`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'YUKSEK' }),
    });
    assert.equal(convertRes.status, 201);
    const converted = await convertRes.json();
    assert.equal(converted.task.title, 'Otomatik haftalık özet');
    assert.equal(converted.task.priority, 'YUKSEK');
    assert.equal(converted.idea.status, 'approved');

    // 3. Add, toggle, and delete subtasks on the created task
    const addSubRes = await fetch(`${baseUrl}/api/tasks/${converted.task.id}/subtasks`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Taslak şablonu çıkar' }),
    });
    assert.equal(addSubRes.status, 201);
    const addedSub = await addSubRes.json();
    assert.equal(addedSub.task.subtaskCount, 1);
    assert.equal(addedSub.task.subtaskDoneCount, 0);

    const toggleSubRes = await fetch(`${baseUrl}/api/subtasks/${addedSub.subtask.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ done: true }),
    });
    assert.equal(toggleSubRes.status, 200);
    const toggledSub = await toggleSubRes.json();
    assert.equal(toggledSub.subtask.done, true);
    assert.equal(toggledSub.task.subtaskDoneCount, 1);

    const delSubRes = await fetch(`${baseUrl}/api/subtasks/${addedSub.subtask.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delSubRes.status, 200);
    const deletedSub = await delSubRes.json();
    assert.equal(deletedSub.task.subtaskCount, 0);
  });
});

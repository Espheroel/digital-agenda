import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPublicConfig, loadConfig, PROJECT_ROOT } from '../src/config/env.js';
import { createRealtimeHub } from '../src/server/realtime.js';

describe('Phase 3 (Supabase Realtime Broadcast, CSP, and PWA assets)', () => {
  it('publishes lightweight workspace signal to Supabase Realtime Broadcast without leaking secrets', async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    };

    const config = loadConfig({
      DB_PROVIDER: 'supabase',
      SUPABASE_URL: 'https://demo-proj.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo_only',
      SUPABASE_SECRET_KEY: 'sb_secret_never_expose',
    });

    const pub = getPublicConfig(config);
    assert.equal(pub.supabaseUrl, 'https://demo-proj.supabase.co');
    assert.equal(pub.supabasePublishableKey, 'sb_publishable_demo_only');
    assert.ok(!JSON.stringify(pub).includes('sb_secret_never_expose'));

    const hub = createRealtimeHub(config, { fetchFn });
    assert.equal(hub.supabaseBroadcastEnabled, true);

    hub.broadcast('idea:created', {
      projectId: 'prj_123',
      idea: { id: 'ide_1', title: 'Yeni fikir' },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://demo-proj.supabase.co/realtime/v1/api/broadcast');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.messages[0].topic, 'ajanda:workspace');
    assert.equal(body.messages[0].payload.event, 'idea:created');
    assert.equal(body.messages[0].payload.projectId, 'prj_123');
    hub.closeAll();
  });

  it('ships valid PWA manifest, SVG icon, and API-safe service worker', () => {
    const manifestPath = path.join(PROJECT_ROOT, 'src', 'ui', 'manifest.webmanifest');
    const iconPath = path.join(PROJECT_ROOT, 'src', 'ui', 'icons', 'icon.svg');
    const swPath = path.join(PROJECT_ROOT, 'src', 'ui', 'sw.js');

    assert.ok(fs.existsSync(manifestPath));
    assert.ok(fs.existsSync(iconPath));
    assert.ok(fs.existsSync(swPath));

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');

    const sw = fs.readFileSync(swPath, 'utf8');
    assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  });
});

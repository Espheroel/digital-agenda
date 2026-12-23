import { loadConfig } from '../src/config/env.js';
import { seedDatabase } from '../src/auth-db/seed.js';
import { createApp } from '../src/server/app.js';

let appInstance = null;
let initPromise = null;

async function ensureAppReady() {
  if (!appInstance) {
    const config = loadConfig();
    appInstance = createApp({ config });
    initPromise = (async () => {
      await appInstance.authDb.init();
      if (config.seedDemoData) {
        await seedDatabase(appInstance.authDb);
      }
    })().catch((err) => {
      // Allow subsequent requests to retry initialization if a transient boot error occurs
      appInstance = null;
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
  return appInstance;
}

export default async function handler(req, res) {
  try {
    const app = await ensureAppReady();
    await app.requestListener(req, res);
  } catch (err) {
    console.error('[vercel-handler] Başlatma veya istek hatası:', err);
    if (!res.headersSent) {
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Sunucu başlatılırken veya istek işlenirken beklenmeyen bir hata oluştu.',
          },
        })
      );
    }
  }
}

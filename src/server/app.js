import http from 'node:http';
import {
  SESSION_COOKIE_NAME,
  createAuthDb,
  parseCookies,
} from '../auth-db/index.js';
import { createDriveService } from '../drive-service/index.js';
import { checkSupabaseConnection } from '../supabase/client.js';
import { sendError, sendJson, serveStaticFile } from './httpUtils.js';
import { createRealtimeHub } from './realtime.js';
import { registerAuthRoutes } from './routes/authRoutes.js';
import { registerProjectRoutes } from './routes/projectRoutes.js';
import { registerIdeaRoutes } from './routes/ideaRoutes.js';
import { registerTaskRoutes } from './routes/taskRoutes.js';
import { registerStickyNoteRoutes } from './routes/stickyNoteRoutes.js';
import { registerDriveRoutes } from './routes/driveRoutes.js';
import { registerActivityRoutes } from './routes/activityRoutes.js';

export function createApp({
  config,
  db = null,
  driveClientOverride = null,
  fetchFnOverride = fetch,
} = {}) {
  const authDb = createAuthDb(config, db);
  const realtime = createRealtimeHub(config);

  const driveService = createDriveService({
    config,
    activityLogsRepo: authDb.activityLogs,
    projectsRepo: authDb.projects,
    oauthTokensRepo: authDb.oauthTokens,
    realtime,
    clientOverride: driveClientOverride,
    fetchFn: fetchFnOverride,
  });

  async function recordActivity({
    projectId = null,
    actor = null,
    action,
    driveFileId = null,
    entityType,
    entityId = null,
    summary,
    meta = null,
    metadata = {},
  }) {
    const entry = await authDb.activityLogs.record({
      projectId,
      actorId: actor?.id || null,
      actorName: actor?.name || 'Sistem',
      action,
      driveFileId,
      entityType,
      entityId,
      summary,
      meta: meta || metadata,
    });
    realtime.broadcast('activity:logged', entry);
    return entry;
  }

  const handleAuthRoutes = registerAuthRoutes({ authDb, config, driveService, recordActivity });
  const handleProjectRoutes = registerProjectRoutes({ authDb, realtime, recordActivity });
  const handleIdeaRoutes = registerIdeaRoutes({ authDb, realtime, recordActivity });
  const handleTaskRoutes = registerTaskRoutes({ authDb, realtime, recordActivity });
  const handleStickyNoteRoutes = registerStickyNoteRoutes({ authDb, realtime, recordActivity });
  const handleDriveRoutes = registerDriveRoutes({ authDb, driveService, config });
  const handleActivityRoutes = registerActivityRoutes({ authDb });

  async function resolveSessionUser(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) return null;
    return await authDb.auth.getSessionUser(token);
  }

  async function requestListener(req, res) {
    const host = req.headers.host || `${config.host}:${config.port || 80}`;
    const url = new URL(req.url || '/', `http://${host}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === '/api/health') {
        const driveStatus = driveService.getStatus();
        sendJson(res, 200, {
          ok: true,
          service: 'dijital-ajanda-proje-takip',
          dbProvider: authDb.provider || config.dbProvider || 'sqlite',
          supabaseConfigured: Boolean(config.supabase?.url && config.supabase?.publishableKey),
          driveMode: driveStatus.mode,
          driveConfigured: driveStatus.configured,
          sseClients: realtime.clientCount(),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        const user = await resolveSessionUser(req);

        // Public / semi-public auth endpoints
        if (pathname.startsWith('/api/auth/')) {
          const handled = await handleAuthRoutes({ req, res, pathname, method, url, user });
          if (handled) return;
        }

        // Everything else under /api/* requires an authenticated session
        if (!user) {
          sendJson(res, 401, {
            error: {
              code: 'UNAUTHORIZED',
              message: 'Bu işlem için oturum açmanız gerekiyor.',
            },
          });
          return;
        }

        if (method === 'GET' && pathname === '/api/supabase/check') {
          const result = await checkSupabaseConnection(config);
          sendJson(res, result.ok ? 200 : 503, result);
          return;
        }

        if (method === 'GET' && pathname === '/api/events/stream') {
          const projectId = url.searchParams.get('projectId') || null;
          realtime.subscribe(req, res, { userId: user.id, projectId });
          return;
        }

        const handlers = [
          handleAuthRoutes,
          handleProjectRoutes,
          handleIdeaRoutes,
          handleTaskRoutes,
          handleStickyNoteRoutes,
          handleDriveRoutes,
          handleActivityRoutes,
        ];
        for (const handler of handlers) {
          const handled = await handler({ req, res, pathname, method, url, user });
          if (handled) return;
        }

        sendJson(res, 404, {
          error: { code: 'API_NOT_FOUND', message: 'API uç noktası bulunamadı.' },
        });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        serveStaticFile(req, res, config.uiDir, pathname);
        return;
      }

      sendJson(res, 405, {
        error: { code: 'METHOD_NOT_ALLOWED', message: 'Desteklenmeyen HTTP yöntemi.' },
      });
    } catch (err) {
      sendError(res, err);
    }
  }

  const server = http.createServer(requestListener);

  function listen(port = config.port, host = config.host) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve(server.address());
      });
    });
  }

  async function close() {
    realtime.closeAll();
    if (server.listening) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    authDb.close();
  }

  return {
    server,
    requestListener,
    authDb,
    driveService,
    realtime,
    listen,
    close,
  };
}

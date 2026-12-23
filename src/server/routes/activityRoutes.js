import { sendJson } from '../httpUtils.js';

export function registerActivityRoutes({ authDb }) {
  return async function handleActivityRoutes({ res, pathname, method, url }) {
    if (method === 'GET' && pathname === '/api/activity-logs') {
      const logs = await authDb.activityLogs.list({
        projectId: url.searchParams.get('projectId') || null,
        entityType: url.searchParams.get('entityType') || null,
        action: url.searchParams.get('action') || null,
        limit: url.searchParams.get('limit') || 100,
      });
      sendJson(res, 200, { logs });
      return true;
    }
    return false;
  };
}

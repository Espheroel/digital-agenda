import { normalizeProjectStatus } from '../../auth-db/index.js';
import { validateDriveId } from '../../drive-service/index.js';
import { HttpError, readJsonBody, sendJson } from '../httpUtils.js';

export function registerProjectRoutes({ authDb, realtime, recordActivity }) {
  return async function handleProjectRoutes({ req, res, pathname, method, url, user }) {
    if (method === 'GET' && pathname === '/api/projects') {
      const status = url.searchParams.get('status') || null;
      const q = url.searchParams.get('q') || null;
      const projects = await authDb.projects.list({ status, q });
      sendJson(res, 200, { projects });
      return true;
    }

    if (method === 'POST' && pathname === '/api/projects') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) throw new HttpError('Proje adı zorunludur.', 400, 'VALIDATION_ERROR');
      const status = normalizeProjectStatus(body.status, 'active');
      if (!status) throw new HttpError('Geçersiz proje durumu (idea | active | done).', 400, 'VALIDATION_ERROR');
      const rawFolderId = String(body.driveFolderId ?? body.drive_folder_id ?? '').trim();
      const driveFolderId = rawFolderId ? validateDriveId(rawFolderId, 'drive_folder_id') : '';

      const project = await authDb.projects.create({
        name,
        status,
        description: body.description || '',
        driveFolderId,
        createdBy: user.id,
      });

      await recordActivity({
        projectId: project.id,
        actor: user,
        action: 'project_create',
        entityType: 'project',
        entityId: project.id,
        summary: `"${project.name}" projesi oluşturuldu.`,
        meta: { status: project.status, driveFolderId: project.drive_folder_id },
      });
      realtime.broadcast('project:created', { projectId: project.id, project });
      sendJson(res, 201, { project });
      return true;
    }

    const detailMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (!detailMatch) return false;
    const projectId = decodeURIComponent(detailMatch[1]);

    if (method === 'GET') {
      const project = await authDb.projects.getById(projectId);
      if (!project) throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');
      sendJson(res, 200, { project });
      return true;
    }

    if (method === 'PATCH') {
      const existing = await authDb.projects.getById(projectId);
      if (!existing) throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');
      const body = await readJsonBody(req);

      const patch = {};
      if (body.name !== undefined) {
        const cleanName = String(body.name).trim();
        if (!cleanName) throw new HttpError('Proje adı boş olamaz.', 400, 'VALIDATION_ERROR');
        patch.name = cleanName;
      }
      if (body.status !== undefined) {
        const normalized = normalizeProjectStatus(body.status, null);
        if (!normalized) {
          throw new HttpError('Geçersiz proje durumu (idea | active | done).', 400, 'VALIDATION_ERROR');
        }
        patch.status = normalized;
      }
      if (body.description !== undefined) {
        patch.description = String(body.description);
      }
      if (body.driveFolderId !== undefined || body.drive_folder_id !== undefined) {
        const rawFolderId = String(body.driveFolderId ?? body.drive_folder_id ?? '').trim();
        patch.driveFolderId = rawFolderId ? validateDriveId(rawFolderId, 'drive_folder_id') : '';
      }

      const project = await authDb.projects.update(projectId, patch);
      await recordActivity({
        projectId: project.id,
        actor: user,
        action: 'project_update',
        entityType: 'project',
        entityId: project.id,
        summary: `"${project.name}" projesi güncellendi.`,
        meta: {
          changedFields: Object.keys(patch),
          status: project.status,
          driveFolderId: project.drive_folder_id,
        },
      });
      realtime.broadcast('project:updated', { projectId: project.id, project });
      sendJson(res, 200, { project });
      return true;
    }

    if (method === 'DELETE') {
      const existing = await authDb.projects.getById(projectId);
      if (!existing) throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');

      await recordActivity({
        projectId: null,
        actor: user,
        action: 'project_delete',
        entityType: 'project',
        entityId: projectId,
        summary: `"${existing.name}" projesi silindi.`,
      });
      await authDb.projects.delete(projectId);
      realtime.broadcast('project:deleted', { projectId });
      sendJson(res, 200, { ok: true, id: projectId });
      return true;
    }

    return false;
  };
}

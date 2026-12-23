import { TASK_PRIORITIES, normalizeTaskStatus } from '../../auth-db/index.js';
import { HttpError, readJsonBody, sendJson } from '../httpUtils.js';

const TASK_STATUS_LABELS = {
  todo: 'Yapılacak',
  doing: 'Devam Ediyor',
  done: 'Tamamlandı',
};

export function registerTaskRoutes({ authDb, realtime, recordActivity }) {
  async function createTaskForProject({ projectId, body, user, res }) {
    const project = await authDb.projects.getById(projectId);
    if (!project) throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');

    const title = String(body.title || '').trim();
    if (!title) throw new HttpError('Görev başlığı zorunludur.', 400, 'VALIDATION_ERROR');
    const status = normalizeTaskStatus(body.status, 'todo');
    if (!status) {
      throw new HttpError('Geçersiz görev durumu (todo | doing | done).', 400, 'VALIDATION_ERROR');
    }
    const priority =
      body.priority && TASK_PRIORITIES.includes(body.priority) ? body.priority : 'ORTA';

    const task = await authDb.tasks.create({
      projectId,
      title,
      description: body.description || '',
      status,
      priority,
      assignee: body.assignee || '',
      assigneeId: body.assigneeId || body.assignee_id || null,
      dueDate: body.dueDate ?? body.due_date ?? null,
      createdBy: user.id,
    });
    await authDb.projects.touchUpdatedAt(projectId);

    await recordActivity({
      projectId,
      actor: user,
      action: 'task_create',
      entityType: 'task',
      entityId: task.id,
      summary: `"${task.title}" görevi oluşturuldu.`,
      meta: { status: task.status, priority: task.priority, dueDate: task.due_date, assignee: task.assignee },
    });
    realtime.broadcast('task:created', { projectId, task });
    sendJson(res, 201, { task });
  }

  return async function handleTaskRoutes({ req, res, pathname, method, url, user }) {
    if (pathname === '/api/tasks') {
      if (method === 'GET') {
        const tasks = await authDb.tasks.list({
          projectId: url.searchParams.get('projectId') || null,
          status: url.searchParams.get('status') || null,
          assigneeId: url.searchParams.get('assigneeId') || null,
          q: url.searchParams.get('q') || null,
        });
        sendJson(res, 200, { tasks });
        return true;
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const projectId = String(body.projectId || body.project_id || '').trim();
        if (!projectId) throw new HttpError('Proje seçimi zorunludur.', 400, 'VALIDATION_ERROR');
        await createTaskForProject({ projectId, body, user, res });
        return true;
      }
    }

    const projectTasksMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tasks$/);
    if (projectTasksMatch) {
      const projectId = decodeURIComponent(projectTasksMatch[1]);
      if (method === 'GET') {
        const project = await authDb.projects.getById(projectId);
        if (!project) throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');
        const tasks = await authDb.tasks.list({
          projectId,
          status: url.searchParams.get('status') || null,
        });
        sendJson(res, 200, { tasks });
        return true;
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        await createTaskForProject({ projectId, body, user, res });
        return true;
      }
    }

    const subtasksMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/subtasks$/);
    if (subtasksMatch && method === 'POST') {
      const taskId = decodeURIComponent(subtasksMatch[1]);
      const existingTask = await authDb.tasks.getById(taskId);
      if (!existingTask) throw new HttpError('Görev bulunamadı.', 404, 'TASK_NOT_FOUND');

      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      if (!title) throw new HttpError('Alt görev başlığı zorunludur.', 400, 'VALIDATION_ERROR');

      const subtask = await authDb.tasks.addSubtask({ taskId, title });
      const task = await authDb.tasks.getById(taskId);
      realtime.broadcast('task:updated', { projectId: existingTask.projectId, task });
      sendJson(res, 201, { subtask, task });
      return true;
    }

    const subtaskItemMatch = pathname.match(/^\/api\/subtasks\/([^/]+)$/);
    if (subtaskItemMatch) {
      const subtaskId = decodeURIComponent(subtaskItemMatch[1]);
      const existingSub = await authDb.tasks.getSubtaskById(subtaskId);
      if (!existingSub) throw new HttpError('Alt görev bulunamadı.', 404, 'SUBTASK_NOT_FOUND');

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const subtask = await authDb.tasks.updateSubtask(subtaskId, {
          title: body.title,
          done: body.done,
        });
        const task = await authDb.tasks.getById(existingSub.taskId);
        if (task) realtime.broadcast('task:updated', { projectId: task.projectId, task });
        sendJson(res, 200, { subtask, task });
        return true;
      }

      if (method === 'DELETE') {
        await authDb.tasks.deleteSubtask(subtaskId);
        const task = await authDb.tasks.getById(existingSub.taskId);
        if (task) realtime.broadcast('task:updated', { projectId: task.projectId, task });
        sendJson(res, 200, { ok: true, id: subtaskId, task });
        return true;
      }
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (taskMatch) {
      const taskId = decodeURIComponent(taskMatch[1]);
      const existing = await authDb.tasks.getById(taskId);
      if (!existing) throw new HttpError('Görev bulunamadı.', 404, 'TASK_NOT_FOUND');

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const patch = {};
        if (body.title !== undefined) {
          const cleanTitle = String(body.title).trim();
          if (!cleanTitle) throw new HttpError('Görev başlığı boş olamaz.', 400, 'VALIDATION_ERROR');
          patch.title = cleanTitle;
        }
        if (body.description !== undefined) patch.description = String(body.description);
        if (body.status !== undefined) {
          const normalized = normalizeTaskStatus(body.status, null);
          if (!normalized) {
            throw new HttpError('Geçersiz görev durumu (todo | doing | done).', 400, 'VALIDATION_ERROR');
          }
          patch.status = normalized;
        }
        if (body.priority !== undefined) {
          if (!TASK_PRIORITIES.includes(body.priority)) {
            throw new HttpError('Geçersiz görev önceliği.', 400, 'VALIDATION_ERROR');
          }
          patch.priority = body.priority;
        }
        if (body.assignee !== undefined) patch.assignee = String(body.assignee || '');
        if (body.assigneeId !== undefined || body.assignee_id !== undefined) {
          patch.assigneeId = body.assigneeId ?? body.assignee_id ?? null;
        }
        if (body.dueDate !== undefined || body.due_date !== undefined) {
          patch.dueDate = body.dueDate ?? body.due_date ?? null;
        }

        const task = await authDb.tasks.update(taskId, patch);
        await authDb.projects.touchUpdatedAt(existing.projectId);

        const statusChanged = patch.status && patch.status !== existing.status;
        await recordActivity({
          projectId: existing.projectId,
          actor: user,
          action: 'task_update',
          entityType: 'task',
          entityId: taskId,
          summary: statusChanged
            ? `"${task.title}" görevi ${TASK_STATUS_LABELS[task.status] || task.status} durumuna alındı.`
            : `"${task.title}" görevi güncellendi.`,
          meta: statusChanged ? { from: existing.status, to: task.status } : {},
        });
        realtime.broadcast('task:updated', { projectId: existing.projectId, task });
        sendJson(res, 200, { task });
        return true;
      }

      if (method === 'DELETE') {
        await authDb.tasks.delete(taskId);
        await authDb.projects.touchUpdatedAt(existing.projectId);

        await recordActivity({
          projectId: existing.projectId,
          actor: user,
          action: 'task_delete',
          entityType: 'task',
          entityId: taskId,
          summary: `"${existing.title}" görevi silindi.`,
        });
        realtime.broadcast('task:deleted', { projectId: existing.projectId, taskId });
        sendJson(res, 200, { ok: true, id: taskId });
        return true;
      }
    }

    return false;
  };
}

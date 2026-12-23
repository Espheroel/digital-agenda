import { normalizeIdeaStatus } from '../../auth-db/index.js';
import { HttpError, readJsonBody, sendJson } from '../httpUtils.js';

const IDEA_STATUS_LABELS = {
  review: 'Değerlendirilecek',
  approved: 'Onaylandı',
  archive: 'Arşiv',
};

export function registerIdeaRoutes({ authDb, realtime, recordActivity }) {
  return async function handleIdeaRoutes({ req, res, pathname, method, url, user }) {
    const projectIdeasMatch = pathname.match(/^\/api\/projects\/([^/]+)\/ideas$/);
    if (projectIdeasMatch) {
      const projectId = decodeURIComponent(projectIdeasMatch[1]);
      const project = await authDb.projects.getById(projectId);
      if (!project) throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');

      if (method === 'GET') {
        const status = url.searchParams.get('status') || null;
        const ideas = await authDb.ideas.listByProject(projectId, { status });
        sendJson(res, 200, { ideas });
        return true;
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        if (!title) throw new HttpError('Fikir başlığı zorunludur.', 400, 'VALIDATION_ERROR');
        const status = normalizeIdeaStatus(body.status, 'review');
        if (!status) {
          throw new HttpError('Geçersiz fikir durumu (review | approved | archive).', 400, 'VALIDATION_ERROR');
        }
        const authorName = String(body.authorName ?? body.author_name ?? user.name).trim() || user.name;
        const content = String(body.content ?? body.description ?? '').trim();

        const idea = await authDb.ideas.create({
          projectId,
          title,
          content,
          status,
          tags: body.tags || [],
          authorId: user.id,
          authorName,
        });
        await authDb.projects.touchUpdatedAt(projectId);

        await recordActivity({
          projectId,
          actor: { ...user, name: authorName },
          action: 'idea_create',
          entityType: 'idea',
          entityId: idea.id,
          summary: `"${idea.title}" fikri eklendi.`,
          meta: { ideaId: idea.id, status: idea.status, authorName },
        });
        realtime.broadcast('idea:created', { projectId, idea });
        sendJson(res, 201, { idea });
        return true;
      }
    }

    const voteMatch = pathname.match(/^\/api\/ideas\/([^/]+)\/vote$/);
    if (voteMatch && method === 'POST') {
      const ideaId = decodeURIComponent(voteMatch[1]);
      const existingIdea = await authDb.ideas.getById(ideaId);
      if (!existingIdea) throw new HttpError('Fikir bulunamadı.', 404, 'IDEA_NOT_FOUND');

      const result = await authDb.ideas.toggleVote(ideaId, user.id);
      await recordActivity({
        projectId: existingIdea.projectId,
        actor: user,
        action: 'idea_update',
        entityType: 'idea',
        entityId: ideaId,
        summary: result.voted
          ? `"${existingIdea.title}" fikrine oy verdi (toplam ${result.voteCount}).`
          : `"${existingIdea.title}" fikrinden oyunu geri çekti (toplam ${result.voteCount}).`,
        meta: { voted: result.voted, voteCount: result.voteCount },
      });
      realtime.broadcast('idea:updated', { projectId: existingIdea.projectId, idea: result.idea });
      sendJson(res, 200, result);
      return true;
    }

    const convertMatch = pathname.match(/^\/api\/ideas\/([^/]+)\/convert-to-task$/);
    if (convertMatch && method === 'POST') {
      const ideaId = decodeURIComponent(convertMatch[1]);
      const existingIdea = await authDb.ideas.getById(ideaId);
      if (!existingIdea) throw new HttpError('Fikir bulunamadı.', 404, 'IDEA_NOT_FOUND');

      const body = await readJsonBody(req);
      const task = await authDb.tasks.create({
        projectId: existingIdea.projectId,
        title: String(body.title || existingIdea.title).trim(),
        description: String(body.description ?? existingIdea.content ?? '').trim(),
        status: 'todo',
        priority: body.priority || 'ORTA',
        assignee: body.assignee || '',
        assigneeId: body.assigneeId || body.assignee_id || null,
        dueDate: body.dueDate ?? body.due_date ?? null,
        createdBy: user.id,
      });

      const updatedIdea =
        existingIdea.status === 'approved'
          ? existingIdea
          : await authDb.ideas.update(ideaId, { status: 'approved' });
      await authDb.projects.touchUpdatedAt(existingIdea.projectId);

      await recordActivity({
        projectId: existingIdea.projectId,
        actor: user,
        action: 'task_create',
        entityType: 'task',
        entityId: task.id,
        summary: `"${existingIdea.title}" fikri göreve dönüştürüldü.`,
        meta: { sourceIdeaId: ideaId, taskId: task.id },
      });
      realtime.broadcast('idea:updated', { projectId: existingIdea.projectId, idea: updatedIdea });
      realtime.broadcast('task:created', { projectId: existingIdea.projectId, task });
      sendJson(res, 201, { task, idea: updatedIdea });
      return true;
    }

    const commentMatch = pathname.match(/^\/api\/ideas\/([^/]+)\/comments$/);
    if (commentMatch && method === 'POST') {
      const ideaId = decodeURIComponent(commentMatch[1]);
      const existingIdea = await authDb.ideas.getById(ideaId);
      if (!existingIdea) throw new HttpError('Fikir bulunamadı.', 404, 'IDEA_NOT_FOUND');

      const body = await readJsonBody(req);
      const text = String(body.body || '').trim();
      if (!text) throw new HttpError('Yorum metni boş olamaz.', 400, 'VALIDATION_ERROR');

      const comment = await authDb.ideas.addComment({
        ideaId,
        authorId: user.id,
        body: text,
      });
      await authDb.projects.touchUpdatedAt(existingIdea.projectId);

      await recordActivity({
        projectId: existingIdea.projectId,
        actor: user,
        action: 'idea_comment',
        entityType: 'idea',
        entityId: ideaId,
        summary: `"${existingIdea.title}" fikrine yorum eklendi.`,
        meta: { commentId: comment.id },
      });
      realtime.broadcast('idea:commented', {
        projectId: existingIdea.projectId,
        ideaId,
        comment,
      });
      sendJson(res, 201, { comment });
      return true;
    }

    const ideaMatch = pathname.match(/^\/api\/ideas\/([^/]+)$/);
    if (ideaMatch) {
      const ideaId = decodeURIComponent(ideaMatch[1]);
      const existing = await authDb.ideas.getById(ideaId);
      if (!existing) throw new HttpError('Fikir bulunamadı.', 404, 'IDEA_NOT_FOUND');

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const patch = {};
        if (body.title !== undefined) {
          const cleanTitle = String(body.title).trim();
          if (!cleanTitle) throw new HttpError('Fikir başlığı boş olamaz.', 400, 'VALIDATION_ERROR');
          patch.title = cleanTitle;
        }
        if (body.content !== undefined || body.description !== undefined) {
          patch.content = String(body.content ?? body.description ?? '');
        }
        if (body.tags !== undefined) patch.tags = body.tags;
        if (body.status !== undefined) {
          const normalized = normalizeIdeaStatus(body.status, null);
          if (!normalized) {
            throw new HttpError('Geçersiz fikir durumu (review | approved | archive).', 400, 'VALIDATION_ERROR');
          }
          patch.status = normalized;
        }

        const idea = await authDb.ideas.update(ideaId, patch);
        await authDb.projects.touchUpdatedAt(existing.projectId);

        const statusChanged = patch.status && patch.status !== existing.status;
        await recordActivity({
          projectId: existing.projectId,
          actor: user,
          action: 'idea_update',
          entityType: 'idea',
          entityId: ideaId,
          summary: statusChanged
            ? `"${idea.title}" fikrinin durumu ${IDEA_STATUS_LABELS[idea.status] || idea.status} olarak güncellendi.`
            : `"${idea.title}" fikri güncellendi.`,
          meta: statusChanged ? { from: existing.status, to: idea.status } : {},
        });
        realtime.broadcast('idea:updated', { projectId: existing.projectId, idea });
        sendJson(res, 200, { idea });
        return true;
      }

      if (method === 'DELETE') {
        await authDb.ideas.delete(ideaId);
        await authDb.projects.touchUpdatedAt(existing.projectId);

        await recordActivity({
          projectId: existing.projectId,
          actor: user,
          action: 'idea_delete',
          entityType: 'idea',
          entityId: ideaId,
          summary: `"${existing.title}" fikri silindi.`,
        });
        realtime.broadcast('idea:deleted', { projectId: existing.projectId, ideaId });
        sendJson(res, 200, { ok: true, id: ideaId });
        return true;
      }
    }

    return false;
  };
}

import { HttpError, readJsonBody, sendJson } from '../httpUtils.js';

export function registerStickyNoteRoutes({ authDb, realtime, recordActivity }) {
  return async function handleStickyNoteRoutes({ req, res, pathname, method, url, user }) {
    if (pathname === '/api/sticky-notes') {
      if (method === 'GET') {
        const notes = await authDb.stickyNotes.list({
          color: url.searchParams.get('color') || null,
          projectId: url.searchParams.get('projectId') || null,
          q: url.searchParams.get('q') || null,
        });
        sendJson(res, 200, { notes });
        return true;
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        const content = String(body.content || '').trim();
        if (!content && !title) {
          throw new HttpError('Yapışkan not içeriği veya başlık zorunludur.', 400, 'VALIDATION_ERROR');
        }
        const projectId = String(body.projectId || body.project_id || '').trim() || null;
        if (projectId) {
          const project = await authDb.projects.getById(projectId);
          if (!project) throw new HttpError('Seçilen proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');
        }

        const note = await authDb.stickyNotes.create({
          projectId,
          authorId: user.id,
          authorName: user.name,
          title,
          content: content || title,
          color: body.color || 'amber',
          pinned: Boolean(body.pinned),
        });

        await recordActivity({
          projectId,
          actor: user,
          action: 'idea_create',
          entityType: 'idea',
          entityId: note.id,
          summary: `Fikir panosuna yapışkan not ekledi: "${(note.title || note.content).slice(0, 60)}"`,
          meta: { stickyNoteId: note.id, color: note.color },
        });
        realtime.broadcast('note:created', { projectId, note });
        sendJson(res, 201, { note });
        return true;
      }
    }

    const itemMatch = pathname.match(/^\/api\/sticky-notes\/([^/]+)$/);
    if (itemMatch) {
      const noteId = decodeURIComponent(itemMatch[1]);
      const existing = await authDb.stickyNotes.getById(noteId);
      if (!existing) throw new HttpError('Yapışkan not bulunamadı.', 404, 'NOTE_NOT_FOUND');

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const patch = {};
        if (body.title !== undefined) patch.title = String(body.title);
        if (body.content !== undefined) patch.content = String(body.content);
        if (body.color !== undefined) patch.color = String(body.color);
        if (body.pinned !== undefined) patch.pinned = Boolean(body.pinned);
        if (body.projectId !== undefined || body.project_id !== undefined) {
          patch.projectId = body.projectId ?? body.project_id ?? null;
        }

        const note = await authDb.stickyNotes.update(noteId, patch);
        realtime.broadcast('note:updated', { projectId: note.projectId, note });
        sendJson(res, 200, { note });
        return true;
      }

      if (method === 'DELETE') {
        await authDb.stickyNotes.delete(noteId);
        realtime.broadcast('note:deleted', { projectId: existing.projectId, noteId });
        sendJson(res, 200, { ok: true, id: noteId });
        return true;
      }
    }

    return false;
  };
}

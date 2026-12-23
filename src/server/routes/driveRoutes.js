import { HttpError, readJsonBody, readMultipartForm, sendJson } from '../httpUtils.js';

function isUploadedFile(value) {
  return value && typeof value === 'object' && typeof value.arrayBuffer === 'function' && value.size > 0;
}

async function resolveProject(authDb, projectId) {
  const cleanId = String(projectId || '').trim();
  if (!cleanId) {
    throw new HttpError('projectId parametresi zorunludur.', 400, 'VALIDATION_ERROR');
  }
  const project = await authDb.projects.getById(cleanId);
  if (!project) {
    throw new HttpError('Proje bulunamadı.', 404, 'PROJECT_NOT_FOUND');
  }
  return project;
}

export function registerDriveRoutes({ authDb, driveService, config }) {
  return async function handleDriveRoutes({ req, res, pathname, method, url, user }) {
    if (method === 'GET' && pathname === '/api/drive/status') {
      sendJson(res, 200, { status: driveService.getStatus({ userId: user?.id || null }) });
      return true;
    }

    if (method === 'GET' && pathname === '/api/drive/oauth/start') {
      const { authUrl } = driveService.startOAuthFlow(user);
      if (url.searchParams.get('format') === 'json') {
        sendJson(res, 200, { authUrl });
        return true;
      }
      res.writeHead(302, { Location: authUrl, 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }

    if (method === 'GET' && pathname === '/api/drive/oauth/callback') {
      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><html lang="tr"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;"><h2>Google OAuth 2.0 Bağlantısı İptal Edildi</h2><p>Hata: ${oauthError.replace(/[<>&"]/g, '')}</p><a href="/">Uygulamaya dön</a></body></html>`
        );
        return true;
      }
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const result = await driveService.completeOAuthFlow({ code, state, user });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        `<!doctype html><html lang="tr"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;"><h2>Google Drive OAuth 2.0 Bağlantısı Tamamlandı</h2><p>${
          result.receivedRefreshToken
            ? 'Sunucu belleğinde access token ve refresh token alındı.'
            : 'Sunucu belleğinde oturum access token alındı.'
        }</p><a href="/">Uygulamaya dön</a></body></html>`
      );
      return true;
    }

    // -------------------------------------------------------------------------
    // Canonical Drive Backend Proxy Endpoints
    //   GET    /api/drive/files?projectId=...&folderId=...
    //   POST   /api/drive/upload (multipart: projectId, folderId, actorName, file)
    //   PATCH  /api/drive/files/:id (JSON or multipart: projectId, folderId?, actorName, name?, note?, file?)
    //   GET    /api/drive/files/:id/download?projectId=...&folderId=...
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/drive/files') {
      const projectId = String(url.searchParams.get('projectId') || '').trim();
      const folderId = url.searchParams.get('folderId') || '';
      const skipCache = url.searchParams.get('refresh') === '1';
      const actorName = url.searchParams.get('actorName') || '';

      if (!projectId) {
        const result = await driveService.listRootFolderFiles({
          actor: user,
          actorName,
          requestedFolderId: folderId || null,
          skipCache,
        });
        sendJson(res, 200, result);
        return true;
      }

      const project = await resolveProject(authDb, projectId);
      const result = await driveService.listProjectFiles({
        project,
        actor: user,
        actorName,
        requestedFolderId: folderId || null,
        skipCache,
      });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/drive/upload') {
      const formData = await readMultipartForm(req, config.maxUploadBytes);
      const projectId = String(formData.get('projectId') || '').trim();
      const folderId = String(formData.get('folderId') || '').trim();
      const actorName = String(formData.get('actorName') || '').trim();
      const customBaseName = String(formData.get('baseName') || '').trim();
      const note = String(formData.get('note') || formData.get('description') || '').trim();
      const fileEntry = formData.get('file');

      const project = await resolveProject(authDb, projectId);
      if (!isUploadedFile(fileEntry)) {
        throw new HttpError('Yüklenecek dosya alanı ("file") eksik veya boş.', 400, 'VALIDATION_ERROR');
      }

      const buffer = Buffer.from(await fileEntry.arrayBuffer());
      const result = await driveService.uploadProjectFile({
        project,
        actor: user,
        actorName,
        requestedFolderId: folderId || null,
        originalName: fileEntry.name || 'dosya',
        customBaseName,
        mimeType: fileEntry.type || 'application/octet-stream',
        buffer,
        note,
      });
      sendJson(res, 201, result);
      return true;
    }

    const patchCanonicalMatch = pathname.match(/^\/api\/drive\/files\/([^/]+)$/);
    if (patchCanonicalMatch && method === 'PATCH') {
      const fileId = decodeURIComponent(patchCanonicalMatch[1]);
      const contentType = String(req.headers['content-type'] || '').toLowerCase();

      let projectId = '';
      let folderId = '';
      let actorName = '';
      let name = undefined;
      let note = undefined;
      let updateMode = 'in_place_version';
      let uploadedName = '';
      let mimeType = 'application/octet-stream';
      let buffer = null;

      if (contentType.includes('multipart/form-data')) {
        const formData = await readMultipartForm(req, config.maxUploadBytes);
        projectId = String(formData.get('projectId') || '').trim();
        folderId = String(formData.get('folderId') || '').trim();
        actorName = String(formData.get('actorName') || '').trim();
        if (formData.has('name')) name = String(formData.get('name') || '');
        if (formData.has('note')) note = String(formData.get('note') || '');
        else if (formData.has('description')) note = String(formData.get('description') || '');
        updateMode = String(formData.get('updateMode') || 'in_place_version').trim();
        const fileEntry = formData.get('file');
        if (isUploadedFile(fileEntry)) {
          buffer = Buffer.from(await fileEntry.arrayBuffer());
          uploadedName = fileEntry.name || '';
          mimeType = fileEntry.type || 'application/octet-stream';
        }
      } else {
        const body = await readJsonBody(req);
        projectId = String(body.projectId || '').trim();
        folderId = String(body.folderId || '').trim();
        actorName = String(body.actorName || '').trim();
        if (body.name !== undefined) name = String(body.name);
        if (body.note !== undefined) note = String(body.note);
        else if (body.description !== undefined) note = String(body.description);
        if (body.updateMode) updateMode = String(body.updateMode);
      }

      const project = await resolveProject(authDb, projectId);
      const result = await driveService.updateProjectFile({
        project,
        actor: user,
        actorName,
        requestedFolderId: folderId || null,
        fileId,
        name,
        note,
        uploadedName,
        mimeType,
        buffer,
        updateMode,
      });
      sendJson(res, 200, result);
      return true;
    }

    const downloadCanonicalMatch = pathname.match(/^\/api\/drive\/files\/([^/]+)\/download$/);
    if (downloadCanonicalMatch && method === 'GET') {
      const fileId = decodeURIComponent(downloadCanonicalMatch[1]);
      const projectId = url.searchParams.get('projectId') || '';
      const folderId = url.searchParams.get('folderId') || '';
      const project = await resolveProject(authDb, projectId);

      const { file, buffer } = await driveService.downloadProjectFile({
        project,
        actor: user,
        requestedFolderId: folderId || null,
        fileId,
      });
      const safeDownloadName = String(file.name || 'dosya').replace(/[\r\n"]/g, '_');
      res.writeHead(200, {
        'Content-Type': file.mimeType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeDownloadName}"`,
        'Content-Length': buffer.length,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(buffer);
      return true;
    }

    // -------------------------------------------------------------------------
    // Legacy Project-Scoped Routes (delegate to the same verified driveService)
    // -------------------------------------------------------------------------
    const listOrUploadMatch = pathname.match(/^\/api\/projects\/([^/]+)\/drive\/files$/);
    if (listOrUploadMatch) {
      const projectId = decodeURIComponent(listOrUploadMatch[1]);
      const project = await resolveProject(authDb, projectId);

      if (method === 'GET') {
        const skipCache = url.searchParams.get('refresh') === '1';
        const folderId = url.searchParams.get('folderId') || null;
        const result = await driveService.listProjectFiles({
          project,
          actor: user,
          requestedFolderId: folderId,
          skipCache,
        });
        sendJson(res, 200, result);
        return true;
      }

      if (method === 'POST') {
        const formData = await readMultipartForm(req, config.maxUploadBytes);
        const fileEntry = formData.get('file');
        if (!isUploadedFile(fileEntry)) {
          throw new HttpError('Yüklenecek dosya alanı ("file") eksik.', 400, 'VALIDATION_ERROR');
        }
        const buffer = Buffer.from(await fileEntry.arrayBuffer());
        const customBaseName = String(formData.get('baseName') || '').trim();
        const note = String(formData.get('note') || formData.get('description') || '').trim();
        const folderId = String(formData.get('folderId') || '').trim() || null;

        const result = await driveService.uploadProjectFile({
          project,
          actor: user,
          requestedFolderId: folderId,
          originalName: fileEntry.name || 'dosya',
          customBaseName,
          mimeType: fileEntry.type || 'application/octet-stream',
          buffer,
          note,
        });
        sendJson(res, 201, result);
        return true;
      }
    }

    const updateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/drive\/files\/([^/]+)\/update$/);
    if (updateMatch && method === 'POST') {
      const projectId = decodeURIComponent(updateMatch[1]);
      const fileId = decodeURIComponent(updateMatch[2]);
      const project = await resolveProject(authDb, projectId);

      const formData = await readMultipartForm(req, config.maxUploadBytes);
      const fileEntry = formData.get('file');
      if (!isUploadedFile(fileEntry)) {
        throw new HttpError('Güncellenecek dosya alanı ("file") eksik.', 400, 'VALIDATION_ERROR');
      }
      const buffer = Buffer.from(await fileEntry.arrayBuffer());
      const updateMode = String(formData.get('updateMode') || 'in_place_version').trim();
      const rawNote = formData.has('note')
        ? String(formData.get('note') || '').trim()
        : formData.has('description')
          ? String(formData.get('description') || '').trim()
          : undefined;

      const result = await driveService.updateProjectFile({
        project,
        actor: user,
        fileId,
        uploadedName: fileEntry.name || '',
        mimeType: fileEntry.type || 'application/octet-stream',
        buffer,
        note: rawNote,
        updateMode,
      });
      sendJson(res, 200, result);
      return true;
    }

    const downloadMatch = pathname.match(/^\/api\/projects\/([^/]+)\/drive\/files\/([^/]+)\/download$/);
    if (downloadMatch && method === 'GET') {
      const projectId = decodeURIComponent(downloadMatch[1]);
      const fileId = decodeURIComponent(downloadMatch[2]);
      const project = await resolveProject(authDb, projectId);

      const { file, buffer } = await driveService.downloadProjectFile({
        project,
        actor: user,
        fileId,
      });
      const safeDownloadName = String(file.name || 'dosya').replace(/[\r\n"]/g, '_');
      res.writeHead(200, {
        'Content-Type': file.mimeType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeDownloadName}"`,
        'Content-Length': buffer.length,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(buffer);
      return true;
    }

    return false;
  };
}

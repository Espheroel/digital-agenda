export class ApiError extends Error {
  constructor(
    message,
    {
      status = 0,
      code = 'API_ERROR',
      retryable = false,
      googleReason = null,
      googleMessage = null,
      oauthContext = null,
      driveFlags = null,
    } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.googleReason = googleReason;
    this.googleMessage = googleMessage;
    this.oauthContext = oauthContext;
    this.driveFlags = driveFlags;
  }
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};

  if (!res.ok) {
    const err = data?.error || {};
    throw new ApiError(err.message || `İstek başarısız (${res.status})`, {
      status: res.status,
      code: err.code || 'HTTP_ERROR',
      retryable: Boolean(err.retryable),
      googleReason: err.googleReason || null,
      googleMessage: err.googleMessage || null,
      oauthContext: err.oauthContext || null,
      driveFlags: err.driveFlags || null,
    });
  }
  return data;
}

function jsonOptions(method, body) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export const api = {
  // Auth
  me: () => request('/api/auth/me'),
  login: (payload) => request('/api/auth/login', jsonOptions('POST', payload)),
  register: (payload) => request('/api/auth/register', jsonOptions('POST', payload)),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  team: () => request('/api/team'),
  updateTeamMember: (userId, payload) =>
    request(`/api/team/${encodeURIComponent(userId)}`, jsonOptions('PATCH', payload)),

  // Projects
  listProjects: ({ status = '', q = '' } = {}) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    const qs = params.toString();
    return request(`/api/projects${qs ? `?${qs}` : ''}`);
  },
  getProject: (id) => request(`/api/projects/${encodeURIComponent(id)}`),
  createProject: (payload) => request('/api/projects', jsonOptions('POST', payload)),
  updateProject: (id, payload) =>
    request(`/api/projects/${encodeURIComponent(id)}`, jsonOptions('PATCH', payload)),
  deleteProject: (id) =>
    request(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Ideas
  listIdeas: (projectId, { status = '' } = {}) => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/api/projects/${encodeURIComponent(projectId)}/ideas${qs}`);
  },
  createIdea: (projectId, payload) =>
    request(`/api/projects/${encodeURIComponent(projectId)}/ideas`, jsonOptions('POST', payload)),
  updateIdea: (ideaId, payload) =>
    request(`/api/ideas/${encodeURIComponent(ideaId)}`, jsonOptions('PATCH', payload)),
  deleteIdea: (ideaId) =>
    request(`/api/ideas/${encodeURIComponent(ideaId)}`, { method: 'DELETE' }),
  addIdeaComment: (ideaId, body) =>
    request(`/api/ideas/${encodeURIComponent(ideaId)}/comments`, jsonOptions('POST', { body })),
  toggleIdeaVote: (ideaId) =>
    request(`/api/ideas/${encodeURIComponent(ideaId)}/vote`, { method: 'POST' }),
  convertIdeaToTask: (ideaId, payload = {}) =>
    request(`/api/ideas/${encodeURIComponent(ideaId)}/convert-to-task`, jsonOptions('POST', payload)),

  // Tasks & Agenda
  listTasks: ({ projectId = '', status = '', assigneeId = '', q = '' } = {}) => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (status) params.set('status', status);
    if (assigneeId) params.set('assigneeId', assigneeId);
    if (q) params.set('q', q);
    const qs = params.toString();
    return request(`/api/tasks${qs ? `?${qs}` : ''}`);
  },
  createTask: (projectId, payload) =>
    request(`/api/projects/${encodeURIComponent(projectId)}/tasks`, jsonOptions('POST', payload)),
  updateTask: (taskId, payload) =>
    request(`/api/tasks/${encodeURIComponent(taskId)}`, jsonOptions('PATCH', payload)),
  deleteTask: (taskId) =>
    request(`/api/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' }),
  addSubtask: (taskId, title) =>
    request(`/api/tasks/${encodeURIComponent(taskId)}/subtasks`, jsonOptions('POST', { title })),
  updateSubtask: (subtaskId, payload) =>
    request(`/api/subtasks/${encodeURIComponent(subtaskId)}`, jsonOptions('PATCH', payload)),
  deleteSubtask: (subtaskId) =>
    request(`/api/subtasks/${encodeURIComponent(subtaskId)}`, { method: 'DELETE' }),

  // Google Drive Backend Proxy (canonical endpoints)
  driveStatus: () => request('/api/drive/status'),
  listDriveFiles: (projectId, folderId, { refresh = false } = {}) => {
    const params = new URLSearchParams({ projectId });
    if (folderId) params.set('folderId', folderId);
    if (refresh) params.set('refresh', '1');
    return request(`/api/drive/files?${params.toString()}`);
  },
  uploadDriveFile: (formData) =>
    request('/api/drive/upload', {
      method: 'POST',
      body: formData,
    }),
  async uploadDriveFileChunked({
    projectId,
    folderId,
    actorName = '',
    file,
    baseName = '',
    note = '',
    onProgress = null,
  }) {
    const initRes = await request(
      '/api/drive/upload/init',
      jsonOptions('POST', {
        projectId,
        folderId,
        actorName,
        originalName: file.name || 'dosya',
        baseName,
        mimeType: file.type || 'application/octet-stream',
        totalSize: file.size,
        note,
      })
    );

    const chunkSize = initRes.chunkSize || 3 * 1024 * 1024;
    const total = file.size;
    let offset = 0;
    let finalRes = null;

    while (offset < total) {
      const endExclusive = Math.min(offset + chunkSize, total);
      const endInclusive = endExclusive - 1;
      const slice = file.slice(offset, endExclusive);

      const res = await request('/api/drive/upload/chunk', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-upload-token': initRes.uploadToken,
          'x-chunk-start': String(offset),
          'x-chunk-end': String(endInclusive),
          'x-total-size': String(total),
        },
        body: slice,
      });

      offset = endExclusive;
      onProgress?.({
        loaded: offset,
        total,
        pct: Math.min(100, Math.round((offset / total) * 100)),
      });

      if (res.completed) {
        finalRes = res;
        break;
      }
    }

    if (!finalRes?.file) {
      throw new ApiError('Parçalı dosya yüklemesi tamamlanamadı.', { status: 500, code: 'UPLOAD_INCOMPLETE' });
    }
    return finalRes;
  },
  patchDriveFile: (fileId, payloadOrFormData) => {
    if (payloadOrFormData instanceof FormData) {
      return request(`/api/drive/files/${encodeURIComponent(fileId)}`, {
        method: 'PATCH',
        body: payloadOrFormData,
      });
    }
    return request(
      `/api/drive/files/${encodeURIComponent(fileId)}`,
      jsonOptions('PATCH', payloadOrFormData)
    );
  },
  driveDownloadUrl: (projectId, folderId, fileId) => {
    const params = new URLSearchParams({ projectId });
    if (folderId) params.set('folderId', folderId);
    return `/api/drive/files/${encodeURIComponent(fileId)}/download?${params.toString()}`;
  },

  // Sticky Notes / Quick Ideas
  listStickyNotes: ({ color = '', projectId = '', q = '' } = {}) => {
    const params = new URLSearchParams();
    if (color) params.set('color', color);
    if (projectId) params.set('projectId', projectId);
    if (q) params.set('q', q);
    const qs = params.toString();
    return request(`/api/sticky-notes${qs ? `?${qs}` : ''}`);
  },
  createStickyNote: (payload) => request('/api/sticky-notes', jsonOptions('POST', payload)),
  updateStickyNote: (id, payload) =>
    request(`/api/sticky-notes/${encodeURIComponent(id)}`, jsonOptions('PATCH', payload)),
  deleteStickyNote: (id) =>
    request(`/api/sticky-notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Activity Logs
  listActivityLogs: ({ projectId = '', entityType = '', action = '', limit = 100 } = {}) => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (entityType) params.set('entityType', entityType);
    if (action) params.set('action', action);
    params.set('limit', String(limit));
    return request(`/api/activity-logs?${params.toString()}`);
  },
};

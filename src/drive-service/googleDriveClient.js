import crypto from 'node:crypto';
import { classifyGoogleDriveError, DRIVE_ERROR_CODES, DriveError } from './errors.js';
import { parseVersionedName } from './naming.js';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS =
  'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,version,description,parents';

function normalizeDriveFile(raw) {
  const parsed = parseVersionedName(raw.name || '');
  const desc = raw.description || '';
  return {
    id: raw.id,
    name: raw.name,
    mimeType: raw.mimeType || 'application/octet-stream',
    size: Number(raw.size || 0),
    modifiedTime: raw.modifiedTime || raw.createdTime || new Date().toISOString(),
    createdTime: raw.createdTime || raw.modifiedTime || new Date().toISOString(),
    webViewLink: raw.webViewLink || null,
    versionLabel: `v${parsed.versionNumber}`,
    versionNumber: parsed.versionNumber,
    revision: raw.version ? String(raw.version) : null,
    description: desc,
    note: desc,
    parents: Array.isArray(raw.parents) ? raw.parents : [],
    driver: 'google_drive_v3',
  };
}

function buildMultipartBody({ metadata, mimeType, buffer }) {
  const boundary = `----ajandaDrive${crypto.randomBytes(10).toString('hex')}`;
  const headerPart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf8'
  );
  const footerPart = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body: Buffer.concat([headerPart, buffer, footerPart]),
  };
}

export function createGoogleDriveClient(driveConfig, oauthAuth, { fetchFn = fetch } = {}) {
  const timeoutMs = driveConfig.requestTimeoutMs || 15_000;
  const supportsAllDrives = driveConfig.supportsAllDrives !== false;

  async function request(
    url,
    {
      method = 'GET',
      headers = {},
      body = undefined,
      targetType = 'file',
      userId = null,
      sessionAccessToken = null,
      allowTokenRefreshRetry = true,
    } = {}
  ) {
    const token = await oauthAuth.getAccessToken({ sessionAccessToken, userId });

    let res;
    try {
      res = await fetchFn(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (networkErr) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
        httpStatus: 503,
        userMessage:
          networkErr.name === 'TimeoutError'
            ? 'Google Drive isteği zaman aşımına uğradı. Lütfen tekrar deneyin.'
            : 'Google Drive API bağlantısı kurulamadı.',
        retryable: true,
        details: { error: networkErr.message },
      });
    }

    // One-time automatic token refresh on 401 when using backend refresh token flow
    if (res.status === 401 && allowTokenRefreshRetry && !sessionAccessToken) {
      oauthAuth.invalidateAccessToken();
      return request(url, {
        method,
        headers,
        body,
        targetType,
        userId,
        sessionAccessToken: null,
        allowTokenRefreshRetry: false,
      });
    }

    if (!res.ok) {
      let errBody = null;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        errBody = await res.json().catch(() => null);
      } else {
        errBody = await res.text().catch(() => null);
      }
      throw classifyGoogleDriveError({
        status: res.status,
        body: errBody,
        headers: res.headers,
        targetType,
        driveFlags: {
          supportsAllDrives,
          includeItemsFromAllDrives: url.includes('includeItemsFromAllDrives=true'),
        },
        oauthContext: await oauthAuth.getDiagnosticContext({ userId, resolveIfMissing: false }),
      });
    }

    return res;
  }

  async function listFiles(folderId, opts = {}) {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: `files(${FILE_FIELDS})`,
      orderBy: 'modifiedTime desc',
      pageSize: '100',
    });
    if (supportsAllDrives) {
      params.set('supportsAllDrives', 'true');
      params.set('includeItemsFromAllDrives', 'true');
    }

    const res = await request(`${DRIVE_API_BASE}/files?${params.toString()}`, {
      targetType: 'folder',
      userId: opts.userId || null,
      sessionAccessToken: opts.sessionAccessToken || null,
    });
    const data = await res.json();
    return (data.files || []).map(normalizeDriveFile);
  }

  async function getFileMetadata(fileId, opts = {}) {
    const params = new URLSearchParams({ fields: FILE_FIELDS });
    if (supportsAllDrives) params.set('supportsAllDrives', 'true');
    const res = await request(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`, {
      targetType: 'file',
      userId: opts.userId || null,
      sessionAccessToken: opts.sessionAccessToken || null,
    });
    return normalizeDriveFile(await res.json());
  }

  async function uploadNewFile({ folderId, fileName, mimeType, buffer, description = '' }, opts = {}) {
    const params = new URLSearchParams({
      uploadType: 'multipart',
      fields: FILE_FIELDS,
    });
    if (supportsAllDrives) params.set('supportsAllDrives', 'true');

    const { contentType, body } = buildMultipartBody({
      metadata: {
        name: fileName,
        parents: [folderId],
        description: description || undefined,
      },
      mimeType,
      buffer,
    });

    const res = await request(`${DRIVE_UPLOAD_BASE}/files?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      targetType: 'folder',
      userId: opts.userId || null,
      sessionAccessToken: opts.sessionAccessToken || null,
    });
    return normalizeDriveFile(await res.json());
  }

  async function updateFileMetadata({ fileId, name, description }, opts = {}) {
    const params = new URLSearchParams({ fields: FILE_FIELDS });
    if (supportsAllDrives) params.set('supportsAllDrives', 'true');

    const metadata = {};
    if (name !== undefined) metadata.name = name;
    if (description !== undefined) metadata.description = description;

    const res = await request(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(metadata),
      targetType: 'file',
      userId: opts.userId || null,
      sessionAccessToken: opts.sessionAccessToken || null,
    });
    return normalizeDriveFile(await res.json());
  }

  async function updateExistingFile({ fileId, fileName, mimeType, buffer, description }, opts = {}) {
    const params = new URLSearchParams({
      uploadType: 'multipart',
      fields: FILE_FIELDS,
    });
    if (supportsAllDrives) params.set('supportsAllDrives', 'true');

    const metadata = { name: fileName };
    if (description !== undefined) metadata.description = description;

    const { contentType, body } = buildMultipartBody({
      metadata,
      mimeType,
      buffer,
    });

    const res = await request(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': contentType },
        body,
        targetType: 'file',
        userId: opts.userId || null,
        sessionAccessToken: opts.sessionAccessToken || null,
      }
    );
    return normalizeDriveFile(await res.json());
  }

  async function downloadFile(fileId, opts = {}) {
    const meta = await getFileMetadata(fileId, opts);
    const params = new URLSearchParams({ alt: 'media' });
    if (supportsAllDrives) params.set('supportsAllDrives', 'true');
    const res = await request(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`, {
      targetType: 'file',
      userId: opts.userId || null,
      sessionAccessToken: opts.sessionAccessToken || null,
    });
    const arrayBuffer = await res.arrayBuffer();
    return {
      file: meta,
      buffer: Buffer.from(arrayBuffer),
    };
  }

  async function initResumableUpload(
    { folderId, fileName, mimeType, totalSize, description = '' },
    opts = {}
  ) {
    const params = new URLSearchParams({
      uploadType: 'resumable',
      fields: FILE_FIELDS,
    });
    if (supportsAllDrives) params.set('supportsAllDrives', 'true');

    const metadata = {
      name: fileName,
      parents: [folderId],
      description: description || undefined,
    };

    const res = await request(`${DRIVE_UPLOAD_BASE}/files?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType || 'application/octet-stream',
        'X-Upload-Content-Length': String(totalSize),
      },
      body: JSON.stringify(metadata),
      targetType: 'folder',
      userId: opts.userId || null,
      sessionAccessToken: opts.sessionAccessToken || null,
    });

    const uploadSessionUri = res.headers.get('location') || '';
    if (!uploadSessionUri) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
        httpStatus: 502,
        userMessage: 'Google Drive resumable upload oturum adresi (Location) alınamadı.',
        retryable: true,
      });
    }
    return { uploadSessionUri };
  }

  async function uploadResumableChunk(
    { uploadSessionUri, chunkBuffer, start, end, totalSize, mimeType },
    opts = {}
  ) {
    const token = await oauthAuth.getAccessToken({
      sessionAccessToken: opts.sessionAccessToken || null,
      userId: opts.userId || null,
    });

    let res;
    try {
      res = await fetchFn(uploadSessionUri, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': mimeType || 'application/octet-stream',
          'Content-Length': String(chunkBuffer.length),
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        },
        body: chunkBuffer,
        signal: AbortSignal.timeout(Math.max(timeoutMs, 30_000)),
      });
    } catch (networkErr) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
        httpStatus: 503,
        userMessage: 'Google Drive parça yüklemesi sırasında bağlantı kesildi.',
        retryable: true,
        details: { error: networkErr.message },
      });
    }

    if (res.status === 308) {
      return { completed: false, nextOffset: end + 1 };
    }

    if (res.ok) {
      const payload = await res.json();
      return { completed: true, file: normalizeDriveFile(payload) };
    }

    let errBody = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) errBody = await res.json().catch(() => null);
    else errBody = await res.text().catch(() => null);

    throw classifyGoogleDriveError({
      status: res.status,
      body: errBody,
      headers: res.headers,
      targetType: 'file',
      driveFlags: { supportsAllDrives, includeItemsFromAllDrives: false },
      oauthContext: await oauthAuth.getDiagnosticContext({
        userId: opts.userId || null,
        resolveIfMissing: false,
      }),
    });
  }

  return {
    mode: 'live',
    listFiles,
    getFileMetadata,
    uploadNewFile,
    initResumableUpload,
    uploadResumableChunk,
    updateFileMetadata,
    updateExistingFile,
    downloadFile,
    getAuthSummary: (opts = {}) => oauthAuth.getSafeSummary(opts),
  };
}

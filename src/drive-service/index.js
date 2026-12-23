import crypto from 'node:crypto';
import { createOAuthDriveAuth } from './auth.js';
import { DRIVE_ERROR_CODES, DriveError, validateDriveId } from './errors.js';
import { createGoogleDriveClient } from './googleDriveClient.js';
import { createMockDriveClient } from './mockDriveClient.js';
import { buildInitialVersionName, buildNextVersionName, splitExtension } from './naming.js';
import { FolderListCache, RateLimiter, withDriveRetry } from './quota.js';

const EXTENSION_MIME_FALLBACK = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
};

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.msi',
  '.dll',
  '.com',
  '.scr',
  '.js',
  '.mjs',
  '.html',
  '.htm',
]);

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
// 3 MB = 12 * 256 KB (strict multiple of Google Drive's 256 KB resumable granularity, safely under Vercel's 4.5 MB cap)
export const RESUMABLE_CHUNK_SIZE_BYTES = 3 * 1024 * 1024;
const RESUMABLE_TOKEN_TTL_MS = 60 * 60 * 1000;

function normalizeMime(rawMime) {
  return String(rawMime || '').split(';')[0].trim().toLowerCase();
}

export function createDriveService({
  config,
  activityLogsRepo,
  projectsRepo = null,
  oauthTokensRepo = null,
  realtime = null,
  clientOverride = null,
  fetchFn = fetch,
}) {
  const driveConfig = config.drive;
  const oauthAuth = createOAuthDriveAuth(driveConfig, { fetchFn, oauthTokensRepo });
  const liveClient = createGoogleDriveClient(driveConfig, oauthAuth, { fetchFn });
  const mockFallbackClient = createMockDriveClient(driveConfig, { modeLabel: 'mock_fallback' });
  const mockClient = createMockDriveClient(driveConfig, { modeLabel: 'mock' });
  const pendingOAuthStates = new Map(); // state -> { userId, expiresAt }

  function resolveActiveClient(userId = null) {
    if (clientOverride) {
      return { client: clientOverride, warning: null };
    }
    const summary = oauthAuth.getSafeSummary({ userId });
    // Completing /api/auth/login -> /api/auth/callback immediately activates live Drive
    if (summary.hasPersistedToken) {
      return { client: liveClient, warning: null };
    }
    if (driveConfig.mode === 'live') {
      if (summary.configured) {
        return { client: liveClient, warning: null };
      }
      return {
        client: mockFallbackClient,
        warning:
          summary.error ||
          'Google OAuth 2.0 yetkilendirmesi henüz yapılmadı; uygulama çökmeden mock_fallback modunda çalışıyor. Bağlanmak için /api/auth/login adresini açın.',
      };
    }
    return {
      client: mockClient,
      warning: summary.oauthClientConfigured
        ? 'DRIVE_MODE=mock aktif ve OAuth 2.0 istemcisi hazır. Gerçek Google Drive hesabınızı bağlamak için /api/auth/login adresini açın.'
        : 'DRIVE_MODE=mock aktif: Dosyalar yerel simülasyon klasöründe saklanıyor. Gerçek Google Drive bağlantısı için GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET ayarlayın.',
    };
  }

  const rateLimiter = new RateLimiter({ limitPerMinute: driveConfig.rateLimitPerMin });
  const listCache = new FolderListCache({ ttlMs: driveConfig.listCacheTtlMs });
  const allowedMimeSet = new Set(
    (driveConfig.allowedMimeTypes || []).map((m) => normalizeMime(m)).filter(Boolean)
  );

  const telemetry = {
    totalCalls: 0,
    totalRetries: 0,
    totalErrors: 0,
    cacheHits: 0,
    lastError: null,
  };

  const oauthStateSecret = String(
    config.sessionSecret || config.oauthTokenEncryptionKey || 'ajanda-oauth-state-fallback'
  );

  async function logActivity(entry) {
    if (!activityLogsRepo) return null;
    try {
      const logged = await activityLogsRepo.record(entry);
      if (realtime && logged) {
        realtime.broadcast('activity:logged', logged);
      }
      return logged;
    } catch (err) {
      console.error('[activity] Log kaydı yazılamadı:', err?.message || err);
      return null;
    }
  }

  function pruneOAuthStates() {
    const now = Date.now();
    for (const [key, entry] of pendingOAuthStates.entries()) {
      if (entry.expiresAt <= now) pendingOAuthStates.delete(key);
    }
  }

  function signOAuthState(payload) {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', oauthStateSecret)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  function verifySignedOAuthState(state) {
    const raw = String(state || '');
    const dotIdx = raw.indexOf('.');
    if (dotIdx <= 0 || dotIdx === raw.length - 1) return null;
    const encoded = raw.slice(0, dotIdx);
    const sig = raw.slice(dotIdx + 1);
    const expected = crypto
      .createHmac('sha256', oauthStateSecret)
      .update(encoded)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
        return null;
      }
      return { userId: parsed.uid || null, expiresAt: parsed.exp };
    } catch {
      return null;
    }
  }

  function startOAuthFlow(user = null) {
    pruneOAuthStates();
    const expiresAt = Date.now() + OAUTH_STATE_TTL_MS;
    const state = signOAuthState({
      n: crypto.randomBytes(12).toString('base64url'),
      uid: user?.id || null,
      exp: expiresAt,
    });
    pendingOAuthStates.set(state, {
      userId: user?.id || null,
      expiresAt,
    });
    const authUrl = oauthAuth.buildAuthorizationUrl({ state });
    return { authUrl, state };
  }

  async function completeOAuthFlow({ code, state, user = null }) {
    pruneOAuthStates();
    const entry = pendingOAuthStates.get(state) || verifySignedOAuthState(state);
    if (!entry) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED,
        httpStatus: 400,
        userMessage: 'OAuth 2.0 state doğrulaması başarısız veya süresi dolmuş.',
        retryable: false,
      });
    }
    if (entry.userId && user?.id && entry.userId !== user.id) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED,
        httpStatus: 403,
        userMessage: 'OAuth 2.0 oturum eşleşmesi doğrulanamadı.',
        retryable: false,
      });
    }
    pendingOAuthStates.delete(state);

    const result = await oauthAuth.exchangeAuthorizationCode(code, { userId: user?.id || null });
    listCache.invalidate();

    await logActivity({
      projectId: null,
      actorId: user?.id || null,
      actorName: result.connectedName || user?.name || result.connectedEmail || 'Sistem',
      action: 'oauth_connect',
      driveFileId: null,
      entityType: 'drive_auth',
      entityId: 'oauth2',
      summary: `Google Drive OAuth 2.0 bağlantısı tamamlandı${
        result.connectedEmail ? ` (${result.connectedEmail})` : ''
      }.`,
      meta: {
        receivedRefreshToken: result.receivedRefreshToken,
        connectedEmail: result.connectedEmail,
        expiresInSec: result.expiresInSec,
      },
    });
    return result;
  }

  function assertProjectFolderMatch(project, requestedFolderId = null) {
    const projectFolderId = String(project?.drive_folder_id ?? project?.driveFolderId ?? '').trim();
    if (!projectFolderId) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Bu projeye henüz drive_folder_id atanmamış.',
        retryable: false,
      });
    }
    const validProjectFolder = validateDriveId(projectFolderId, 'drive_folder_id');
    if (
      requestedFolderId !== null &&
      requestedFolderId !== undefined &&
      String(requestedFolderId).trim() !== ''
    ) {
      const validRequested = validateDriveId(requestedFolderId, 'folderId');
      if (validRequested !== validProjectFolder) {
        throw new DriveError({
          code: DRIVE_ERROR_CODES.DRIVE_FOLDER_MISMATCH,
          httpStatus: 403,
          userMessage: 'İstenen folderId, veritabanındaki proje drive_folder_id değeriyle eşleşmiyor.',
          retryable: false,
        });
      }
    }
    return validProjectFolder;
  }

  function validateFileMeta(originalName, rawMimeType, totalSize = null) {
    if (totalSize !== null && (!Number.isFinite(totalSize) || totalSize <= 0)) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Yüklenecek dosya boş olamaz.',
        retryable: false,
      });
    }
    const { ext } = splitExtension(originalName || '');
    if (ext && BLOCKED_EXTENSIONS.has(ext)) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_UNSUPPORTED_MIME_TYPE,
        httpStatus: 415,
        userMessage: `Güvenlik nedeniyle "${ext}" uzantılı dosyalara izin verilmiyor.`,
        retryable: false,
      });
    }

    let resolvedMime = normalizeMime(rawMimeType);
    if (!resolvedMime || resolvedMime === 'application/octet-stream') {
      if (ext && EXTENSION_MIME_FALLBACK[ext]) {
        resolvedMime = EXTENSION_MIME_FALLBACK[ext];
      }
    }

    if (allowedMimeSet.size > 0 && (!resolvedMime || !allowedMimeSet.has(resolvedMime))) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_UNSUPPORTED_MIME_TYPE,
        httpStatus: 415,
        userMessage: `Desteklenmeyen dosya türü (${resolvedMime || ext || 'bilinmiyor'}).`,
        retryable: false,
      });
    }

    return resolvedMime || 'application/octet-stream';
  }

  function validateUploadFile(buffer, originalName, rawMimeType) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Yüklenecek dosya boş olamaz.',
        retryable: false,
      });
    }
    if (Number.isFinite(config.maxUploadBytes) && buffer.length > config.maxUploadBytes) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FILE_TOO_LARGE,
        httpStatus: 413,
        userMessage: `Dosya boyutu izin verilen üst sınırı (${config.maxUploadMb} MB) aşıyor.`,
        retryable: false,
      });
    }

    return validateFileMeta(originalName, rawMimeType, buffer.length);
  }

  function encryptUploadToken(payload) {
    const key = crypto.createHash('sha256').update(oauthStateSecret).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
  }

  function decryptUploadToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    try {
      const key = crypto.createHash('sha256').update(oauthStateSecret).digest();
      const iv = Buffer.from(parts[0], 'base64url');
      const tag = Buffer.from(parts[1], 'base64url');
      const enc = Buffer.from(parts[2], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const raw = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async function runProtected(fn, { projectId, actorName, actorId, actionName, targetMeta = {} }) {
    try {
      return await withDriveRetry(
        async () => {
          rateLimiter.consume();
          telemetry.totalCalls += 1;
          return fn();
        },
        {
          maxRetries: driveConfig.maxRetries,
          baseDelayMs: driveConfig.retryBaseDelayMs,
          maxDelayMs: driveConfig.retryMaxDelayMs,
          onRetry: ({ attempt, delayMs, error }) => {
            telemetry.totalRetries += 1;
            logActivity({
              projectId,
              actorId: actorId || null,
              actorName: actorName || 'Sistem',
              action: 'drive_retry',
              driveFileId: targetMeta.fileId || null,
              entityType: 'drive_file',
              entityId: targetMeta.fileId || targetMeta.folderId || null,
              summary: `Drive isteği yeniden deneniyor (#${attempt}, ${delayMs}ms): ${error.code}`,
              meta: { ...targetMeta, actionName, attempt, delayMs, errorCode: error.code },
            });
          },
        }
      );
    } catch (err) {
      const normalized =
        err instanceof DriveError
          ? err
          : new DriveError({
              code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
              httpStatus: 502,
              userMessage: 'Google Drive işlemi tamamlanamadı.',
              details: { error: err?.message || String(err) },
            });

      telemetry.totalErrors += 1;
      const oauthContext = await oauthAuth
        .getDiagnosticContext({ userId: actorId || null, resolveIfMissing: true })
        .catch(() => null);
      const driveFlags = normalized.details?.driveFlags || {
        supportsAllDrives: driveConfig.supportsAllDrives,
        includeItemsFromAllDrives: actionName === 'listFiles' ? driveConfig.supportsAllDrives : false,
      };
      normalized.details = {
        ...(normalized.details || {}),
        folderId: targetMeta.folderId || null,
        driveFlags,
        ...(oauthContext ? { oauthContext } : {}),
      };

      telemetry.lastError = {
        code: normalized.code,
        message: normalized.userMessage,
        at: new Date().toISOString(),
      };

      console.error('[drive-api] Request failed', {
        projectId,
        folderId: targetMeta.folderId || null,
        actionName,
        errorCode: normalized.code,
        googleReason: normalized.googleReason,
        googleMessage: normalized.details?.message || null,
        httpStatus: normalized.httpStatus,
        supportsAllDrives: driveFlags.supportsAllDrives,
        includeItemsFromAllDrives: driveFlags.includeItemsFromAllDrives,
        connectedEmail: oauthContext?.connectedEmail || null,
        grantedScopes: oauthContext?.grantedScopes || null,
        configuredScopes: oauthContext?.configuredScopes || null,
      });

      await logActivity({
        projectId,
        actorId: actorId || null,
        actorName: actorName || 'Sistem',
        action: 'drive_error',
        driveFileId: targetMeta.fileId || null,
        entityType: 'drive_file',
        entityId: targetMeta.fileId || targetMeta.folderId || null,
        summary: `Drive hatası (${normalized.code}): ${normalized.userMessage}`,
        meta: {
          ...targetMeta,
          actionName,
          errorCode: normalized.code,
          googleReason: normalized.googleReason,
          googleMessage: normalized.details?.message || null,
          httpStatus: normalized.httpStatus,
          supportsAllDrives: driveFlags.supportsAllDrives,
          includeItemsFromAllDrives: driveFlags.includeItemsFromAllDrives,
          connectedEmail: oauthContext?.connectedEmail || null,
          grantedScopes: oauthContext?.grantedScopes || null,
          configuredScopes: oauthContext?.configuredScopes || null,
        },
      });
      throw normalized;
    }
  }

  function resolveActor(actor, actorNameOverride) {
    return {
      actorId: actor?.id || null,
      actorName: String(actorNameOverride || actor?.name || 'Sistem').trim() || 'Sistem',
    };
  }

  function responseEnvelopeMeta(client, warning, userId = null) {
    const authSummary = client.getAuthSummary({ userId });
    return {
      mode: client.mode,
      authType: authSummary.authType || (client.mode === 'live' ? 'oauth2' : 'mock'),
      configured: client.mode === 'live' ? authSummary.configured : false,
      connectedEmail: authSummary.connectedEmail || null,
      warning,
    };
  }

  async function listFolderById({ projectId = null, folderId, actor, actorName = '', skipCache = false }) {
    const { client, warning } = resolveActiveClient(actor?.id || null);
    const resolvedActor = resolveActor(actor, actorName);

    if (!skipCache) {
      const cached = listCache.get(folderId);
      if (cached) {
        telemetry.cacheHits += 1;
        await logActivity({
          projectId,
          actorId: resolvedActor.actorId,
          actorName: resolvedActor.actorName,
          action: 'list',
          driveFileId: null,
          entityType: 'drive_folder',
          entityId: folderId,
          summary: `Drive klasöründeki ${cached.length} dosya listelendi (önbellek).`,
          meta: { folderId, count: cached.length, fromCache: true, mode: client.mode },
        });
        return {
          projectId,
          driveFolderId: folderId,
          files: cached,
          folderConfigured: true,
          fromCache: true,
          ...responseEnvelopeMeta(client, warning, actor?.id || null),
        };
      }
    }

    const files = await runProtected(() => client.listFiles(folderId, { userId: actor?.id || null }), {
      projectId,
      actorId: resolvedActor.actorId,
      actorName: resolvedActor.actorName,
      actionName: 'listFiles',
      targetMeta: { folderId },
    });

    listCache.set(folderId, files);
    await logActivity({
      projectId,
      actorId: resolvedActor.actorId,
      actorName: resolvedActor.actorName,
      action: 'list',
      driveFileId: null,
      entityType: 'drive_folder',
      entityId: folderId,
      summary: `Drive klasöründeki ${files.length} dosya listelendi.`,
      meta: { folderId, count: files.length, fromCache: false, mode: client.mode },
    });

    return {
      projectId,
      driveFolderId: folderId,
      files,
      folderConfigured: true,
      fromCache: false,
      ...responseEnvelopeMeta(client, warning, actor?.id || null),
    };
  }

  async function listRootFolderFiles({
    actor,
    actorName = '',
    requestedFolderId = null,
    skipCache = false,
  }) {
    const rootFolderId = String(driveConfig.rootFolderId || '').trim();
    if (!rootFolderId) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Ortak kök klasör tanımlı değil (DRIVE_ROOT_FOLDER_ID) ve projectId belirtilmedi.',
        retryable: false,
      });
    }
    const validRoot = validateDriveId(rootFolderId, 'DRIVE_ROOT_FOLDER_ID');
    if (requestedFolderId && String(requestedFolderId).trim() !== '') {
      const validRequested = validateDriveId(requestedFolderId, 'folderId');
      if (validRequested !== validRoot) {
        throw new DriveError({
          code: DRIVE_ERROR_CODES.DRIVE_FOLDER_MISMATCH,
          httpStatus: 403,
          userMessage: 'İstenen folderId, DRIVE_ROOT_FOLDER_ID değeriyle eşleşmiyor.',
          retryable: false,
        });
      }
    }
    return listFolderById({
      projectId: null,
      folderId: validRoot,
      actor,
      actorName,
      skipCache,
    });
  }

  async function listProjectFiles({
    project,
    actor,
    actorName = '',
    requestedFolderId = null,
    skipCache = false,
  }) {
    const { client, warning } = resolveActiveClient(actor?.id || null);
    const projectFolderId = String(project?.drive_folder_id ?? project?.driveFolderId ?? '').trim();
    if (!projectFolderId && !requestedFolderId) {
      return {
        projectId: project.id,
        driveFolderId: '',
        files: [],
        folderConfigured: false,
        fromCache: false,
        ...responseEnvelopeMeta(client, warning, actor?.id || null),
      };
    }

    const folderId = assertProjectFolderMatch(project, requestedFolderId);
    return listFolderById({
      projectId: project.id,
      folderId,
      actor,
      actorName,
      skipCache,
    });
  }

  async function uploadProjectFile({
    project,
    actor,
    actorName = '',
    requestedFolderId = null,
    originalName,
    customBaseName = '',
    mimeType = 'application/octet-stream',
    buffer,
    note = '',
    description = '',
  }) {
    const { client, warning } = resolveActiveClient(actor?.id || null);
    const folderId = assertProjectFolderMatch(project, requestedFolderId);
    const resolvedMime = validateUploadFile(buffer, originalName, mimeType);
    const resolvedActor = resolveActor(actor, actorName);
    const finalNote = String(note || description || '').trim();

    const naming = buildInitialVersionName(originalName, { customBaseName });
    const uploaded = await runProtected(
      () =>
        client.uploadNewFile(
          {
            folderId,
            fileName: naming.fileName,
            mimeType: resolvedMime,
            buffer,
            description: finalNote,
          },
          { userId: actor?.id || null }
        ),
      {
        projectId: project.id,
        actorId: resolvedActor.actorId,
        actorName: resolvedActor.actorName,
        actionName: 'uploadNewFile',
        targetMeta: { folderId, fileName: naming.fileName },
      }
    );

    listCache.invalidate(folderId);
    if (projectsRepo) await projectsRepo.touchUpdatedAt(project.id);

    await logActivity({
      projectId: project.id,
      actorId: resolvedActor.actorId,
      actorName: resolvedActor.actorName,
      action: 'upload',
      driveFileId: uploaded.id,
      entityType: 'drive_file',
      entityId: uploaded.id,
      summary: `"${uploaded.name}" dosyası Drive klasörüne yüklendi.`,
      meta: {
        folderId,
        fileName: uploaded.name,
        originalName,
        version: uploaded.versionLabel,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
        note: finalNote,
        mode: client.mode,
      },
    });

    if (realtime) {
      realtime.broadcast('drive:file_uploaded', { projectId: project.id, file: uploaded });
    }
    return {
      file: uploaded,
      ...responseEnvelopeMeta(client, warning, actor?.id || null),
    };
  }

  async function updateProjectFile({
    project,
    actor,
    actorName = '',
    requestedFolderId = null,
    fileId,
    name = undefined,
    note = undefined,
    description = undefined,
    uploadedName = '',
    mimeType = 'application/octet-stream',
    buffer = null,
    updateMode = 'in_place_version',
  }) {
    const { client, warning } = resolveActiveClient(actor?.id || null);
    const folderId = assertProjectFolderMatch(project, requestedFolderId);
    const validFileId = validateDriveId(fileId, 'fileId');
    const resolvedActor = resolveActor(actor, actorName);
    const hasBuffer = Buffer.isBuffer(buffer) && buffer.length > 0;
    const resolvedNote =
      note !== undefined
        ? String(note).trim()
        : description !== undefined
          ? String(description).trim()
          : undefined;

    const current = await runProtected(
      () => client.getFileMetadata(validFileId, { userId: actor?.id || null }),
      {
        projectId: project.id,
        actorId: resolvedActor.actorId,
        actorName: resolvedActor.actorName,
        actionName: 'getFileMetadata',
        targetMeta: { folderId, fileId: validFileId },
      }
    );

    if (
      Array.isArray(current.parents) &&
      current.parents.length > 0 &&
      !current.parents.includes(folderId)
    ) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FOLDER_MISMATCH,
        httpStatus: 403,
        userMessage: 'Bu dosya seçili projenin Drive klasörüne ait değil.',
        retryable: false,
      });
    }

    let updated;
    let modeUsed = 'metadata_only';

    if (hasBuffer) {
      const resolvedMime = validateUploadFile(buffer, uploadedName || current.name, mimeType);
      const naming = buildNextVersionName(current.name, uploadedName);
      const targetName =
        name !== undefined && String(name).trim() ? String(name).trim() : naming.fileName;
      modeUsed = updateMode === 'new_version_copy' ? 'new_version_copy' : 'in_place_version';

      updated =
        modeUsed === 'new_version_copy'
          ? await runProtected(
              () =>
                client.uploadNewFile(
                  {
                    folderId,
                    fileName: targetName,
                    mimeType: resolvedMime,
                    buffer,
                    description: resolvedNote !== undefined ? resolvedNote : current.description,
                  },
                  { userId: actor?.id || null }
                ),
              {
                projectId: project.id,
                actorId: resolvedActor.actorId,
                actorName: resolvedActor.actorName,
                actionName: 'uploadNewVersionCopy',
                targetMeta: { folderId, fileId: validFileId, fileName: targetName },
              }
            )
          : await runProtected(
              () =>
                client.updateExistingFile(
                  {
                    fileId: validFileId,
                    fileName: targetName,
                    mimeType: resolvedMime,
                    buffer,
                    description: resolvedNote,
                  },
                  { userId: actor?.id || null }
                ),
              {
                projectId: project.id,
                actorId: resolvedActor.actorId,
                actorName: resolvedActor.actorName,
                actionName: 'updateExistingFile',
                targetMeta: { folderId, fileId: validFileId, fileName: targetName },
              }
            );
    } else {
      const cleanName = name !== undefined ? String(name).trim() : undefined;
      if (cleanName === undefined && resolvedNote === undefined) {
        throw new DriveError({
          code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
          httpStatus: 400,
          userMessage: 'Güncellemek için en az bir alan (name, note veya yeni dosya) gönderilmelidir.',
          retryable: false,
        });
      }
      if (cleanName !== undefined && cleanName.length === 0) {
        throw new DriveError({
          code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
          httpStatus: 400,
          userMessage: 'Dosya adı boş olamaz.',
          retryable: false,
        });
      }
      updated = await runProtected(
        () =>
          client.updateFileMetadata(
            {
              fileId: validFileId,
              name: cleanName,
              description: resolvedNote,
            },
            { userId: actor?.id || null }
          ),
        {
          projectId: project.id,
          actorId: resolvedActor.actorId,
          actorName: resolvedActor.actorName,
          actionName: 'updateFileMetadata',
          targetMeta: { folderId, fileId: validFileId, fileName: cleanName || current.name },
        }
      );
    }

    listCache.invalidate(folderId);
    if (projectsRepo) await projectsRepo.touchUpdatedAt(project.id);

    await logActivity({
      projectId: project.id,
      actorId: resolvedActor.actorId,
      actorName: resolvedActor.actorName,
      action: 'update',
      driveFileId: updated.id,
      entityType: 'drive_file',
      entityId: updated.id,
      summary: hasBuffer
        ? `"${current.name}" dosyası "${updated.name}" (${updated.versionLabel}) olarak güncellendi.`
        : `"${current.name}" dosyası "${updated.name}" olarak düzenlendi.`,
      meta: {
        folderId,
        previousFileId: validFileId,
        previousName: current.name,
        fileName: updated.name,
        version: updated.versionLabel,
        note: updated.description || '',
        contentUpdated: hasBuffer,
        updateMode: modeUsed,
        size: updated.size,
        mode: client.mode,
      },
    });

    if (realtime) {
      realtime.broadcast('drive:file_updated', {
        projectId: project.id,
        previousFileId: validFileId,
        file: updated,
        updateMode: modeUsed,
      });
    }
    return {
      file: updated,
      ...responseEnvelopeMeta(client, warning, actor?.id || null),
    };
  }

  async function downloadProjectFile({ project, actor, requestedFolderId = null, fileId }) {
    const { client } = resolveActiveClient(actor?.id || null);
    const folderId = assertProjectFolderMatch(project, requestedFolderId);
    const validFileId = validateDriveId(fileId, 'fileId');
    const resolvedActor = resolveActor(actor);

    const result = await runProtected(
      () => client.downloadFile(validFileId, { userId: actor?.id || null }),
      {
        projectId: project.id,
        actorId: resolvedActor.actorId,
        actorName: resolvedActor.actorName,
        actionName: 'downloadFile',
        targetMeta: { folderId, fileId: validFileId },
      }
    );

    if (
      Array.isArray(result.file.parents) &&
      result.file.parents.length > 0 &&
      !result.file.parents.includes(folderId)
    ) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FOLDER_MISMATCH,
        httpStatus: 403,
        userMessage: 'Bu dosya seçili projenin Drive klasörüne ait değil.',
        retryable: false,
      });
    }

    await logActivity({
      projectId: project.id,
      actorId: resolvedActor.actorId,
      actorName: resolvedActor.actorName,
      action: 'drive_download',
      driveFileId: result.file.id,
      entityType: 'drive_file',
      entityId: result.file.id,
      summary: `"${result.file.name}" dosyası indirildi.`,
      meta: {
        folderId,
        fileName: result.file.name,
        size: result.buffer.length,
        mode: client.mode,
      },
    });

    return result;
  }

  function getStatus({ userId = null } = {}) {
    const { client, warning } = resolveActiveClient(userId);
    const oauthSummary = oauthAuth.getSafeSummary({ userId });
    return {
      mode: client.mode,
      requestedMode: driveConfig.mode,
      authType: client.mode === 'live' ? 'oauth2' : oauthSummary.oauthClientConfigured ? 'oauth2' : 'mock',
      configured: client.mode === 'live' ? oauthSummary.configured : false,
      oauthClientConfigured: oauthSummary.oauthClientConfigured,
      hasRefreshToken: oauthSummary.hasRefreshToken,
      hasPersistedToken: oauthSummary.hasPersistedToken,
      hasSessionToken: oauthSummary.hasSessionToken,
      connectedEmail: oauthSummary.connectedEmail,
      grantedScopes: oauthSummary.grantedScopes,
      clientIdMasked: oauthSummary.clientIdMasked,
      credentialsSource: oauthSummary.source || client.getAuthSummary({ userId }).source,
      authError: oauthSummary.error,
      warning,
      supportsAllDrives: driveConfig.supportsAllDrives,
      rootFolderId: driveConfig.rootFolderId || '',
      maxUploadMb: config.maxUploadMb,
      allowedMimeTypes: [...allowedMimeSet],
      listCacheTtlMs: driveConfig.listCacheTtlMs,
      cachedFolderCount: listCache.size(),
      quota: rateLimiter.getSnapshot(),
      telemetry: { ...telemetry },
    };
  }

  async function initChunkedProjectUpload({
    project,
    actor,
    actorName = '',
    requestedFolderId = null,
    originalName,
    customBaseName = '',
    mimeType = 'application/octet-stream',
    totalSize,
    note = '',
  }) {
    const { client, warning } = resolveActiveClient(actor?.id || null);
    const folderId = assertProjectFolderMatch(project, requestedFolderId);
    const parsedTotal = Number(totalSize);
    const resolvedMime = validateFileMeta(originalName, mimeType, parsedTotal);
    const resolvedActor = resolveActor(actor, actorName);
    const finalNote = String(note || '').trim();
    const naming = buildInitialVersionName(originalName, { customBaseName });

    const { uploadSessionUri } = await runProtected(
      () =>
        client.initResumableUpload(
          {
            folderId,
            fileName: naming.fileName,
            mimeType: resolvedMime,
            totalSize: parsedTotal,
            description: finalNote,
          },
          { userId: actor?.id || null }
        ),
      {
        projectId: project.id,
        actorId: resolvedActor.actorId,
        actorName: resolvedActor.actorName,
        actionName: 'initResumableUpload',
        targetMeta: { folderId, fileName: naming.fileName },
      }
    );

    const uploadToken = encryptUploadToken({
      uri: uploadSessionUri,
      projectId: project.id,
      folderId,
      fileName: naming.fileName,
      originalName: String(originalName || ''),
      mimeType: resolvedMime,
      totalSize: parsedTotal,
      note: finalNote,
      actorId: resolvedActor.actorId,
      actorName: resolvedActor.actorName,
      mode: client.mode,
      exp: Date.now() + RESUMABLE_TOKEN_TTL_MS,
    });

    return {
      uploadToken,
      fileName: naming.fileName,
      chunkSize: RESUMABLE_CHUNK_SIZE_BYTES,
      ...responseEnvelopeMeta(client, warning, actor?.id || null),
    };
  }

  async function uploadChunkedProjectFile({ uploadToken, chunkBuffer, start, end, totalSize, actor }) {
    const session = decryptUploadToken(uploadToken);
    if (!session) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Parçalı yükleme oturumu geçersiz veya süresi dolmuş. Lütfen tekrar deneyin.',
        retryable: false,
      });
    }
    if (session.actorId && actor?.id && session.actorId !== actor.id) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED,
        httpStatus: 403,
        userMessage: 'Bu yükleme oturumu başka bir kullanıcıya ait.',
        retryable: false,
      });
    }
    if (!Buffer.isBuffer(chunkBuffer) || chunkBuffer.length === 0) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Yüklenen dosya parçası boş olamaz.',
        retryable: false,
      });
    }
    if (Number(totalSize) !== session.totalSize || start < 0 || end < start || end >= session.totalSize) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Geçersiz dosya parçası aralığı (Content-Range).',
        retryable: false,
      });
    }

    const { client, warning } = resolveActiveClient(actor?.id || null);
    const result = await runProtected(
      () =>
        client.uploadResumableChunk(
          {
            uploadSessionUri: session.uri,
            chunkBuffer,
            start,
            end,
            totalSize: session.totalSize,
            mimeType: session.mimeType,
          },
          { userId: actor?.id || null }
        ),
      {
        projectId: session.projectId,
        actorId: session.actorId,
        actorName: session.actorName,
        actionName: 'uploadResumableChunk',
        targetMeta: { folderId: session.folderId, fileName: session.fileName, start, end },
      }
    );

    if (!result.completed) {
      return {
        completed: false,
        receivedBytes: end + 1,
        totalSize: session.totalSize,
      };
    }

    const uploaded = result.file;
    listCache.invalidate(session.folderId);
    if (projectsRepo) await projectsRepo.touchUpdatedAt(session.projectId);

    await logActivity({
      projectId: session.projectId,
      actorId: session.actorId,
      actorName: session.actorName,
      action: 'upload',
      driveFileId: uploaded.id,
      entityType: 'drive_file',
      entityId: uploaded.id,
      summary: `"${uploaded.name}" dosyası parçalı yükleme ile Drive klasörüne yüklendi.`,
      meta: {
        folderId: session.folderId,
        fileName: uploaded.name,
        originalName: session.originalName,
        version: uploaded.versionLabel,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
        note: session.note,
        chunked: true,
        mode: client.mode,
      },
    });

    if (realtime) {
      realtime.broadcast('drive:file_uploaded', { projectId: session.projectId, file: uploaded });
    }
    return {
      completed: true,
      file: uploaded,
      ...responseEnvelopeMeta(client, warning, actor?.id || null),
    };
  }

  return {
    listRootFolderFiles,
    listProjectFiles,
    uploadProjectFile,
    initChunkedProjectUpload,
    uploadChunkedProjectFile,
    updateProjectFile,
    downloadProjectFile,
    startOAuthFlow,
    completeOAuthFlow,
    getStatus,
    assertProjectFolderMatch,
    invalidateFolderCache: (folderId) => listCache.invalidate(folderId),
  };
}

export { DriveError, DRIVE_ERROR_CODES, validateDriveId } from './errors.js';
export { buildInitialVersionName, buildNextVersionName, parseVersionedName } from './naming.js';

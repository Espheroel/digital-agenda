export const DRIVE_ERROR_CODES = Object.freeze({
  DRIVE_NOT_CONFIGURED: 'DRIVE_NOT_CONFIGURED',
  DRIVE_AUTH_FAILED: 'DRIVE_AUTH_FAILED',
  DRIVE_API_NOT_ENABLED: 'DRIVE_API_NOT_ENABLED',
  DRIVE_INSUFFICIENT_SCOPE: 'DRIVE_INSUFFICIENT_SCOPE',
  DRIVE_PERMISSION_DENIED: 'DRIVE_PERMISSION_DENIED',
  DRIVE_FOLDER_MISMATCH: 'DRIVE_FOLDER_MISMATCH',
  DRIVE_FOLDER_NOT_FOUND: 'DRIVE_FOLDER_NOT_FOUND',
  DRIVE_FILE_NOT_FOUND: 'DRIVE_FILE_NOT_FOUND',
  DRIVE_FILE_TOO_LARGE: 'DRIVE_FILE_TOO_LARGE',
  DRIVE_UNSUPPORTED_MIME_TYPE: 'DRIVE_UNSUPPORTED_MIME_TYPE',
  DRIVE_RATE_LIMITED: 'DRIVE_RATE_LIMITED',
  DRIVE_DAILY_QUOTA_EXCEEDED: 'DRIVE_DAILY_QUOTA_EXCEEDED',
  DRIVE_STORAGE_QUOTA_EXCEEDED: 'DRIVE_STORAGE_QUOTA_EXCEEDED',
  DRIVE_UPSTREAM_UNAVAILABLE: 'DRIVE_UPSTREAM_UNAVAILABLE',
  DRIVE_VALIDATION_ERROR: 'DRIVE_VALIDATION_ERROR',
});

export class DriveError extends Error {
  constructor({
    code = DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
    httpStatus = 502,
    userMessage = 'Google Drive işlemi sırasında beklenmeyen bir hata oluştu.',
    retryable = false,
    retryAfterMs = null,
    googleReason = null,
    details = null,
  } = {}) {
    super(userMessage);
    this.name = 'DriveError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.statusCode = httpStatus;
    this.userMessage = userMessage;
    this.retryable = Boolean(retryable);
    this.retryAfterMs = retryAfterMs;
    this.googleReason = googleReason;
    this.details = details;
  }

  toPublicJson() {
    const out = {
      code: this.code,
      message: this.userMessage,
      retryable: this.retryable,
      retryAfterMs: this.retryAfterMs,
      googleReason: this.googleReason,
    };
    if (this.details?.message) {
      out.googleMessage = String(this.details.message).slice(0, 240);
    }
    if (Array.isArray(this.details?.missingEnvKeys) && this.details.missingEnvKeys.length > 0) {
      out.missingEnvKeys = this.details.missingEnvKeys;
    }
    if (Array.isArray(this.details?.formatWarnings) && this.details.formatWarnings.length > 0) {
      out.formatWarnings = this.details.formatWarnings;
    }
    if (this.details?.oauthContext) {
      out.oauthContext = this.details.oauthContext;
    }
    if (this.details?.driveFlags) {
      out.driveFlags = this.details.driveFlags;
    }
    if (this.details?.folderId) {
      out.folderId = this.details.folderId;
    }
    return out;
  }
}

const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{3,128}$/;

export function validateDriveId(id, label = 'Drive ID') {
  const value = String(id ?? '').trim();
  if (!value || !DRIVE_ID_PATTERN.test(value)) {
    throw new DriveError({
      code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
      httpStatus: 400,
      userMessage: `Geçersiz ${label} formatı. Yalnızca harf, rakam, "-" ve "_" karakterleri kullanılabilir.`,
      retryable: false,
    });
  }
  return value;
}

export function parseRetryAfterMs(headers) {
  if (!headers) return null;
  const raw =
    typeof headers.get === 'function'
      ? headers.get('retry-after')
      : headers['retry-after'] ?? headers['Retry-After'];
  if (!raw) return null;

  const seconds = Number.parseFloat(String(raw));
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(String(raw));
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

function extractGoogleReason(body) {
  if (!body || typeof body !== 'object') return null;
  const errors = body?.error?.errors;
  if (Array.isArray(errors) && errors[0]?.reason) {
    return String(errors[0].reason);
  }
  const status = body?.error?.status;
  if (status) return String(status);
  return null;
}

function extractGoogleMessage(body) {
  if (!body) return null;
  if (typeof body === 'string') return body.slice(0, 240);
  if (body?.error?.message) return String(body.error.message).slice(0, 240);
  return null;
}

export function classifyGoogleDriveError({
  status,
  body = null,
  headers = null,
  targetType = 'file',
  driveFlags = null,
  oauthContext = null,
} = {}) {
  const reason = extractGoogleReason(body);
  const message = extractGoogleMessage(body);
  const retryAfterMs = parseRetryAfterMs(headers);
  const extraDetails = {
    message,
    ...(driveFlags ? { driveFlags } : {}),
    ...(oauthContext ? { oauthContext } : {}),
  };

  if (status === 400) {
    return new DriveError({
      code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
      httpStatus: 400,
      userMessage: 'Google Drive isteği geçersiz parametre içeriyor. Dosya veya klasör ID bilgisini kontrol edin.',
      retryable: false,
      googleReason: reason,
      details: { message },
    });
  }

  if (status === 401) {
    return new DriveError({
      code: DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED,
      httpStatus: 401,
      userMessage:
        'Google Drive OAuth 2.0 kimlik doğrulaması başarısız oldu. Client ID, Client Secret ve Refresh Token bilgilerini kontrol edin veya yeniden bağlanın.',
      retryable: false,
      googleReason: reason,
      details: { message },
    });
  }

  if (status === 403) {
    if (
      reason === 'accessNotConfigured' ||
      reason === 'SERVICE_DISABLED' ||
      /has not been used in project|is disabled/i.test(message || '')
    ) {
      return new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_API_NOT_ENABLED,
        httpStatus: 403,
        userMessage:
          'Google Drive API bu Google Cloud projesinde henüz etkinleştirilmemiş. Cloud Console → APIs & Services → Library → "Google Drive API" etkinleştirip 1-2 dakika bekleyin.',
        retryable: false,
        googleReason: reason || 'accessNotConfigured',
        details: extraDetails,
      });
    }

    if (reason === 'insufficientPermissions' || /insufficient authentication scopes/i.test(message || '')) {
      return new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_INSUFFICIENT_SCOPE,
        httpStatus: 403,
        userMessage:
          'Mevcut OAuth 2.0 belirtecinde yeterli Google Drive yetkisi (scope: https://www.googleapis.com/auth/drive) yok. /api/auth/login ile yeniden bağlanın.',
        retryable: false,
        googleReason: reason || 'insufficientPermissions',
        details: extraDetails,
      });
    }

    if (reason === 'storageQuotaExceeded' || /storage quota/i.test(message || '')) {
      return new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_STORAGE_QUOTA_EXCEEDED,
        httpStatus: 507,
        userMessage:
          'Bağlı Google hesabının veya Ortak Drive (Shared Drive) klasörünün depolama kotası doldu.',
        retryable: false,
        googleReason: reason || 'storageQuotaExceeded',
        details: extraDetails,
      });
    }

    if (reason === 'dailyLimitExceeded' || /daily limit/i.test(message || '')) {
      return new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_DAILY_QUOTA_EXCEEDED,
        httpStatus: 429,
        userMessage:
          'Google Drive günlük API kotası aşıldı. Lütfen Google Cloud Console kota ayarlarını kontrol edin veya daha sonra tekrar deneyin.',
        retryable: false,
        googleReason: reason || 'dailyLimitExceeded',
        details: extraDetails,
      });
    }

    if (
      reason === 'rateLimitExceeded' ||
      reason === 'userRateLimitExceeded' ||
      reason === 'sharingRateLimitExceeded' ||
      /rate limit/i.test(message || '')
    ) {
      return new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_RATE_LIMITED,
        httpStatus: 429,
        userMessage: 'Google Drive istek hızı limiti aşıldı. Kısa süre sonra otomatik yeniden denenecek.',
        retryable: true,
        retryAfterMs,
        googleReason: reason || 'rateLimitExceeded',
        details: extraDetails,
      });
    }

    return new DriveError({
      code: DRIVE_ERROR_CODES.DRIVE_PERMISSION_DENIED,
      httpStatus: 403,
      userMessage: `Bu Drive ${targetType === 'folder' ? 'klasörüne' : 'dosyasına'} erişim izni yok. Hedef klasörü OAuth 2.0 ile bağlanan Google hesabıyla Düzenleyici (Editor) olarak paylaşın.`,
      retryable: false,
      googleReason: reason || 'insufficientFilePermissions',
      details: extraDetails,
    });
  }

  if (status === 404) {
    const isFolder = targetType === 'folder';
    return new DriveError({
      code: isFolder
        ? DRIVE_ERROR_CODES.DRIVE_FOLDER_NOT_FOUND
        : DRIVE_ERROR_CODES.DRIVE_FILE_NOT_FOUND,
      httpStatus: 404,
      userMessage: isFolder
        ? 'Google Drive klasörü bulunamadı veya bağlı Google hesabıyla paylaşılmamış.'
        : 'Google Drive dosyası bulunamadı veya silinmiş.',
      retryable: false,
      googleReason: reason || 'notFound',
      details: { message },
    });
  }

  if (status === 429) {
    return new DriveError({
      code: DRIVE_ERROR_CODES.DRIVE_RATE_LIMITED,
      httpStatus: 429,
      userMessage: 'Google Drive geçici hız sınırına (429) ulaşıldı. Lütfen birkaç saniye sonra tekrar deneyin.',
      retryable: true,
      retryAfterMs,
      googleReason: reason || 'tooManyRequests',
      details: { message },
    });
  }

  if (status >= 500 || status === 0) {
    return new DriveError({
      code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
      httpStatus: 503,
      userMessage: 'Google Drive servisi şu anda geçici olarak yanıt vermiyor. Kısa süre sonra tekrar deneyin.',
      retryable: true,
      retryAfterMs,
      googleReason: reason || 'backendError',
      details: { status, message },
    });
  }

  return new DriveError({
    code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
    httpStatus: status || 502,
    userMessage: 'Google Drive isteği tamamlanamadı.',
    retryable: false,
    googleReason: reason,
    details: { status, message },
  });
}

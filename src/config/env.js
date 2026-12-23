import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

export const DEFAULT_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
];

let envLoaded = false;

function stripWrappingQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function loadDotEnv(envPath = path.join(PROJECT_ROOT, '.env')) {
  if (!fs.existsSync(envPath)) {
    return false;
  }
  const raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key) continue;
    if (Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    const value = stripWrappingQuotes(trimmed.slice(eqIdx + 1)).trim();
    process.env[key] = value;
  }
  return true;
}

function toInt(value, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function toBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'evet'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'hayir', 'hayır'].includes(normalized)) return false;
  return fallback;
}

function resolveMaybeRelative(targetPath, baseDir = PROJECT_ROOT) {
  if (!targetPath) return '';
  if (targetPath === ':memory:') return ':memory:';
  return path.isAbsolute(targetPath) ? targetPath : path.resolve(baseDir, targetPath);
}

function parseMimeList(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) return [...DEFAULT_ALLOWED_MIME_TYPES];
  return [
    ...new Set(
      raw
        .split(',')
        .map((m) => m.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
}

export function loadConfig(overrides = {}) {
  if (!envLoaded) {
    loadDotEnv(path.join(PROJECT_ROOT, '.env.local'));
    loadDotEnv(path.join(PROJECT_ROOT, '.env'));
    envLoaded = true;
  }

  const rawEnv = { ...process.env, ...overrides };
  const isVercel = toBool(rawEnv.VERCEL, false);
  const nodeEnv = rawEnv.NODE_ENV || (isVercel ? 'production' : 'development');
  const isProduction =
    nodeEnv === 'production' ||
    String(rawEnv.VERCEL_ENV || '').trim().toLowerCase() === 'production' ||
    isVercel;
  const rawDriveMode = String(rawEnv.DRIVE_MODE || 'mock').trim().toLowerCase();
  const driveMode = rawDriveMode === 'live' ? 'live' : 'mock';
  // On Vercel, large files use 3 MB chunked Resumable Upload so no artificial size cap is needed (0 = unlimited).
  const defaultUploadMb = isVercel ? 0 : 25;
  const maxUploadMb = toInt(rawEnv.MAX_UPLOAD_MB, defaultUploadMb, {
    min: 0,
    max: 100_000,
  });
  const port = toInt(rawEnv.PORT, 3000, { min: 0, max: 65535 });
  const vercelHost =
    String(rawEnv.VERCEL_PROJECT_PRODUCTION_URL || '').trim() ||
    String(rawEnv.VERCEL_URL || '').trim();
  const inferredVercelUrl = vercelHost
    ? vercelHost.startsWith('http://') || vercelHost.startsWith('https://')
      ? vercelHost
      : `https://${vercelHost}`
    : '';
  const appBaseUrl = String(
    rawEnv.APP_BASE_URL ||
      inferredVercelUrl ||
      `http://127.0.0.1:${port > 0 ? port : 3000}`
  )
    .trim()
    .replace(/\/+$/, '');

  const sessionSecretRaw = rawEnv.SESSION_SECRET || '';
  const sessionSecret =
    sessionSecretRaw && sessionSecretRaw !== 'replace-with-64-char-random-hex'
      ? sessionSecretRaw
      : crypto.randomBytes(32).toString('hex');

  const rootFolderId = (
    rawEnv.DRIVE_ROOT_FOLDER_ID ||
    rawEnv.GOOGLE_DRIVE_SHARED_ROOT_FOLDER_ID ||
    ''
  ).trim();

  const supabaseUrl = String(rawEnv.SUPABASE_URL || '').trim();
  const supabaseSecretKey = String(rawEnv.SUPABASE_SECRET_KEY || '').trim();
  const rawDbProvider = String(rawEnv.DB_PROVIDER || '').trim().toLowerCase();
  const dbProvider =
    rawDbProvider === 'supabase'
      ? 'supabase'
      : rawDbProvider === 'sqlite'
        ? 'sqlite'
        : isVercel && supabaseUrl && supabaseSecretKey
          ? 'supabase'
          : 'sqlite';

  return {
    nodeEnv,
    isProduction,
    isVercel,
    port,
    host: rawEnv.HOST || '127.0.0.1',
    appBaseUrl,
    maxUploadMb,
    maxUploadBytes: maxUploadMb > 0 ? maxUploadMb * 1024 * 1024 : Number.POSITIVE_INFINITY,

    dbProvider,
    dbPath: resolveMaybeRelative(rawEnv.DB_PATH || './data/ajanda.db'),
    supabase: {
      url: supabaseUrl,
      publishableKey: String(rawEnv.SUPABASE_PUBLISHABLE_KEY || '').trim(),
      secretKey: supabaseSecretKey,
      jwksUrl: String(rawEnv.SUPABASE_JWKS_URL || '').trim(),
      databaseUrl: String(rawEnv.DATABASE_URL || '').trim(),
    },
    sessionSecret,
    oauthTokenEncryptionKey: String(rawEnv.OAUTH_TOKEN_ENCRYPTION_KEY || '').trim() || sessionSecret,
    teamInviteCode: String(rawEnv.TEAM_INVITE_CODE || '').trim(),
    teamAllowedEmails: String(rawEnv.TEAM_ALLOWED_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    sessionTtlHours: toInt(rawEnv.SESSION_TTL_HOURS, 168, { min: 1, max: 24 * 30 }),
    seedDemoData: toBool(rawEnv.SEED_DEMO_DATA, true),

    drive: {
      mode: driveMode,
      mockStorageDir: resolveMaybeRelative(
        rawEnv.DRIVE_MOCK_STORAGE_DIR ||
          (isVercel ? path.join(os.tmpdir(), 'ajanda-mock-drive') : './data/mock-drive')
      ),
      oauthClientId: String(
        rawEnv.GOOGLE_CLIENT_ID || rawEnv.GOOGLE_OAUTH_CLIENT_ID || ''
      ).trim(),
      oauthClientSecret: String(
        rawEnv.GOOGLE_CLIENT_SECRET || rawEnv.GOOGLE_OAUTH_CLIENT_SECRET || ''
      ).trim(),
      oauthRefreshToken: String(
        rawEnv.GOOGLE_REFRESH_TOKEN || rawEnv.GOOGLE_OAUTH_REFRESH_TOKEN || ''
      ).trim(),
      oauthRedirectUri: String(
        rawEnv.GOOGLE_REDIRECT_URI ||
          rawEnv.GOOGLE_OAUTH_REDIRECT_URI ||
          `${appBaseUrl}/api/auth/callback`
      ).trim(),
      oauthTokenUri: String(
        rawEnv.GOOGLE_OAUTH_TOKEN_URI || 'https://oauth2.googleapis.com/token'
      ).trim(),
      scopes: rawEnv.GOOGLE_DRIVE_SCOPES || 'https://www.googleapis.com/auth/drive',
      supportsAllDrives: toBool(rawEnv.GOOGLE_DRIVE_SUPPORTS_ALL_DRIVES, true),
      rootFolderId,
      sharedRootFolderId: rootFolderId,
      allowedMimeTypes: parseMimeList(rawEnv.DRIVE_ALLOWED_MIME_TYPES),
      requestTimeoutMs: toInt(rawEnv.DRIVE_REQUEST_TIMEOUT_MS, 15000, { min: 1000, max: 120000 }),
      maxRetries: toInt(rawEnv.DRIVE_MAX_RETRIES, 4, { min: 0, max: 10 }),
      retryBaseDelayMs: toInt(rawEnv.DRIVE_RETRY_BASE_DELAY_MS, 500, { min: 50, max: 10000 }),
      retryMaxDelayMs: toInt(rawEnv.DRIVE_RETRY_MAX_DELAY_MS, 10000, { min: 100, max: 60000 }),
      rateLimitPerMin: toInt(rawEnv.DRIVE_RATE_LIMIT_PER_MIN, 45, { min: 1, max: 600 }),
      listCacheTtlMs: toInt(rawEnv.DRIVE_LIST_CACHE_TTL_MS, 10000, { min: 0, max: 300000 }),
    },

    uiDir: path.join(PROJECT_ROOT, 'src', 'ui'),
    projectRoot: PROJECT_ROOT,
  };
}

/**
 * Returns only non-sensitive configuration fields safe for client exposure.
 * Never includes SESSION_SECRET, OAuth client secret, refresh token, or access token.
 */
export function getPublicConfig(config) {
  const supabaseConfigured = Boolean(config.supabase?.url && config.supabase?.publishableKey);
  return {
    nodeEnv: config.nodeEnv,
    maxUploadMb: config.maxUploadMb,
    dbProvider: config.dbProvider || 'sqlite',
    supabaseConfigured,
    supabaseUrl: supabaseConfigured ? config.supabase.url : '',
    supabasePublishableKey: supabaseConfigured ? config.supabase.publishableKey : '',
    driveMode: config.drive.mode,
    driveRootFolderId: config.drive.rootFolderId || '',
    driveRateLimitPerMin: config.drive.rateLimitPerMin,
    driveSupportsAllDrives: config.drive.supportsAllDrives,
    driveAllowedMimeTypes: config.drive.allowedMimeTypes,
    seedDemoData: config.seedDemoData,
  };
}

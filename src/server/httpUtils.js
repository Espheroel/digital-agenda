import fs from 'node:fs';
import path from 'node:path';
import { AuthError } from '../auth-db/index.js';
import { DriveError } from '../drive-service/index.js';

export class HttpError extends Error {
  constructor(message, statusCode = 400, code = 'BAD_REQUEST', extra = null) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.extra = extra;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com",
};

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

export function sendError(res, err) {
  if (err instanceof DriveError) {
    sendJson(res, err.httpStatus, { error: err.toPublicJson() });
    return;
  }
  if (err instanceof AuthError) {
    sendJson(res, err.statusCode, {
      error: { code: err.code, message: err.message },
    });
    return;
  }
  if (err instanceof HttpError) {
    sendJson(res, err.statusCode, {
      error: { code: err.code, message: err.message, ...(err.extra || {}) },
    });
    return;
  }
  console.error('[server] Beklenmeyen hata:', err);
  sendJson(res, 500, {
    error: { code: 'INTERNAL_ERROR', message: 'Sunucu tarafında beklenmeyen bir hata oluştu.' },
  });
}

export async function readRawBody(req, maxBytes) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const limitMb = Math.max(1, Math.round((maxBytes / (1024 * 1024)) * 10) / 10);
      throw new HttpError(
        `İstek gövdesi çok büyük (maksimum ${limitMb} MB).`,
        413,
        'PAYLOAD_TOO_LARGE'
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new HttpError('Geçersiz JSON gövdesi.', 400, 'INVALID_JSON');
  }
}

export async function readMultipartForm(req, maxBytes) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new HttpError(
      'Dosya yükleme için multipart/form-data içerik tipi gereklidir.',
      415,
      'UNSUPPORTED_MEDIA_TYPE'
    );
  }
  // Allow modest overhead for multipart headers/boundaries while staying safely under Vercel's 4.5 MB cap
  const overheadBytes = Math.min(384 * 1024, Math.max(128 * 1024, Math.floor(maxBytes * 0.1)));
  const rawBuffer = await readRawBody(req, maxBytes + overheadBytes);
  try {
    const response = new Response(rawBuffer, {
      headers: { 'content-type': contentType },
    });
    return await response.formData();
  } catch {
    throw new HttpError('Multipart form verisi ayrıştırılamadı.', 400, 'INVALID_MULTIPART');
  }
}

export function serveStaticFile(req, res, uiDir, pathname) {
  const cleanRel = pathname === '/' ? '/index.html' : pathname;
  let decoded;
  try {
    decoded = decodeURIComponent(cleanRel);
  } catch {
    sendJson(res, 400, { error: { code: 'BAD_PATH', message: 'Geçersiz URL yolu.' } });
    return;
  }

  const normalized = path.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolvedRoot = path.resolve(uiDir);
  let targetPath = path.resolve(resolvedRoot, `.${path.sep}${normalized}`);

  if (!targetPath.startsWith(resolvedRoot)) {
    sendJson(res, 403, { error: { code: 'FORBIDDEN', message: 'Erişim engellendi.' } });
    return;
  }

  if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
    // SPA fallback for client routes without file extensions
    if (!path.extname(normalized)) {
      targetPath = path.join(resolvedRoot, 'index.html');
    } else {
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Dosya bulunamadı.' } });
      return;
    }
  }

  const ext = path.extname(targetPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(targetPath);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    'Content-Length': content.length,
    ...SECURITY_HEADERS,
  });
  res.end(content);
}

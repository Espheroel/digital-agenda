import crypto from 'node:crypto';
import { nowIso } from './db.js';

export const SESSION_COOKIE_NAME = 'ajanda_session';
const AVATAR_COLORS = ['#2563eb', '#0d9488', '#7c3aed', '#d97706', '#dc2626', '#059669'];

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const expected = Buffer.from(keyHex, 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarColor: row.avatar_color,
    createdAt: row.created_at,
  };
}

export function parseCookies(req) {
  const header = req.headers?.cookie;
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

export function shouldUseSecureCookie(config) {
  return Boolean(
    config?.isVercel ||
      (config?.isProduction && String(config?.appBaseUrl || '').startsWith('https://'))
  );
}

export function buildSessionCookie(token, config) {
  const maxAgeSec = (config?.sessionTtlHours || 168) * 3600;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (shouldUseSecureCookie(config)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(config = null) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (shouldUseSecureCookie(config)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export class AuthError extends Error {
  constructor(message, statusCode = 400, code = 'AUTH_ERROR') {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function createAuthService(db, config) {
  const findUserByEmailStmt = db.prepare(`SELECT * FROM users WHERE lower(email) = lower(?)`);
  const findUserByIdStmt = db.prepare(
    `SELECT id, name, email, role, avatar_color, created_at FROM users WHERE id = ?`
  );
  const listUsersStmt = db.prepare(
    `SELECT id, name, email, role, avatar_color, created_at FROM users ORDER BY name ASC`
  );
  const insertUserStmt = db.prepare(`
    INSERT INTO users (id, name, email, role, avatar_color, password_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSessionStmt = db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const findSessionStmt = db.prepare(`
    SELECT s.token_hash, s.expires_at, u.id, u.name, u.email, u.role, u.avatar_color, u.created_at
    FROM sessions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);
  const deleteSessionStmt = db.prepare(`DELETE FROM sessions WHERE token_hash = ?`);
  const purgeExpiredStmt = db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`);
  const updateUserProfileStmt = db.prepare(
    `UPDATE users SET name = ?, role = ?, avatar_color = ? WHERE id = ?`
  );

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(token);
    const createdAt = nowIso();
    const ttlMs = (config.sessionTtlHours || 168) * 3600 * 1000;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    insertSessionStmt.run(tokenHash, userId, expiresAt, createdAt);
    return { token, expiresAt };
  }

  function registerUser({ name, email, password, role = 'Ekip Üyesi', avatarColor = null }) {
    const cleanName = String(name ?? '').trim();
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanPassword = String(password ?? '');
    const cleanRole = String(role || 'Ekip Üyesi').trim();

    if (cleanName.length < 2) {
      throw new AuthError('Ad soyad en az 2 karakter olmalıdır.', 400, 'VALIDATION_ERROR');
    }
    if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      throw new AuthError('Geçerli bir e-posta adresi girin.', 400, 'VALIDATION_ERROR');
    }
    if (cleanPassword.length < 6) {
      throw new AuthError('Şifre en az 6 karakter olmalıdır.', 400, 'VALIDATION_ERROR');
    }

    const existing = findUserByEmailStmt.get(cleanEmail);
    if (existing) {
      throw new AuthError('Bu e-posta adresi zaten kayıtlı.', 409, 'EMAIL_EXISTS');
    }

    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const color =
      avatarColor || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const createdAt = nowIso();
    const passwordHash = hashPassword(cleanPassword);

    insertUserStmt.run(id, cleanName, cleanEmail, cleanRole, color, passwordHash, createdAt);
    const user = toPublicUser(findUserByIdStmt.get(id));
    const session = createSession(id);
    return { user, ...session };
  }

  function ensureUserSeed({ id, name, email, role, avatarColor, password }) {
    const existing = findUserByEmailStmt.get(email);
    if (existing) return toPublicUser(existing);
    const userId = id || `usr_${crypto.randomUUID().slice(0, 12)}`;
    insertUserStmt.run(
      userId,
      name,
      email.toLowerCase(),
      role || 'Ekip Üyesi',
      avatarColor || '#2563eb',
      hashPassword(password),
      nowIso()
    );
    return toPublicUser(findUserByIdStmt.get(userId));
  }

  function loginUser({ email, password }) {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanPassword = String(password ?? '');
    if (!cleanEmail || !cleanPassword) {
      throw new AuthError('E-posta ve şifre zorunludur.', 400, 'VALIDATION_ERROR');
    }

    const row = findUserByEmailStmt.get(cleanEmail);
    if (!row || !verifyPassword(cleanPassword, row.password_hash)) {
      throw new AuthError('E-posta veya şifre hatalı.', 401, 'INVALID_CREDENTIALS');
    }

    purgeExpiredStmt.run(nowIso());
    const session = createSession(row.id);
    return { user: toPublicUser(row), ...session };
  }

  function logoutByToken(token) {
    if (!token) return;
    deleteSessionStmt.run(hashSessionToken(token));
  }

  function getSessionUser(token) {
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    const row = findSessionStmt.get(tokenHash);
    if (!row) return null;
    if (row.expires_at <= nowIso()) {
      deleteSessionStmt.run(tokenHash);
      return null;
    }
    return toPublicUser(row);
  }

  function getUserById(id) {
    if (!id) return null;
    return toPublicUser(findUserByIdStmt.get(id));
  }

  function listUsers() {
    return listUsersStmt.all().map(toPublicUser);
  }

  function updateUserProfile(id, patch = {}) {
    const existing = findUserByIdStmt.get(id);
    if (!existing) return null;
    const nextName =
      patch.name !== undefined && String(patch.name).trim().length >= 2
        ? String(patch.name).trim()
        : existing.name;
    const nextRole =
      patch.role !== undefined && String(patch.role).trim()
        ? String(patch.role).trim().slice(0, 48)
        : existing.role;
    const nextColor =
      patch.avatarColor && /^#[0-9a-fA-F]{6}$/.test(String(patch.avatarColor).trim())
        ? String(patch.avatarColor).trim()
        : existing.avatar_color;
    updateUserProfileStmt.run(nextName, nextRole, nextColor, id);
    return toPublicUser(findUserByIdStmt.get(id));
  }

  return {
    registerUser,
    ensureUserSeed,
    loginUser,
    logoutByToken,
    getSessionUser,
    getUserById,
    listUsers,
    updateUserProfile,
  };
}

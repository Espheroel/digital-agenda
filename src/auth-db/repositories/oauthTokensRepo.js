import crypto from 'node:crypto';
import { nowIso } from '../db.js';

const ENC_PREFIX = 'enc:v1:';

function deriveKey(rawSecret) {
  return crypto
    .createHash('sha256')
    .update(String(rawSecret || 'ajanda-dev-fallback-key'))
    .digest();
}

function encryptToken(plaintext, key) {
  const value = String(plaintext || '');
  if (!value) return '';
  if (value.startsWith(ENC_PREFIX)) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptToken(stored, key) {
  const value = String(stored || '');
  if (!value) return '';
  // Transparently support legacy plaintext rows until overwritten
  if (!value.startsWith(ENC_PREFIX)) return value;
  const parts = value.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function createOAuthTokensRepo(db, encryptionSecret = '') {
  const key = deriveKey(encryptionSecret);
  const getStmt = db.prepare(`SELECT * FROM oauth_tokens WHERE provider = ?`);
  const upsertStmt = db.prepare(`
    INSERT INTO oauth_tokens (
      provider, access_token, refresh_token, expires_at,
      connected_email, connected_name, granted_scopes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET
      access_token = excluded.access_token,
      refresh_token = CASE
        WHEN excluded.refresh_token != '' THEN excluded.refresh_token
        ELSE oauth_tokens.refresh_token
      END,
      expires_at = excluded.expires_at,
      connected_email = CASE
        WHEN excluded.connected_email != '' THEN excluded.connected_email
        ELSE oauth_tokens.connected_email
      END,
      connected_name = CASE
        WHEN excluded.connected_name != '' THEN excluded.connected_name
        ELSE oauth_tokens.connected_name
      END,
      granted_scopes = CASE
        WHEN excluded.granted_scopes != '' THEN excluded.granted_scopes
        ELSE oauth_tokens.granted_scopes
      END,
      updated_at = excluded.updated_at
  `);
  const deleteStmt = db.prepare(`DELETE FROM oauth_tokens WHERE provider = ?`);

  function get(provider = 'google_drive') {
    const row = getStmt.get(provider);
    if (!row) return null;
    return {
      provider: row.provider,
      accessToken: decryptToken(row.access_token, key),
      refreshToken: decryptToken(row.refresh_token, key),
      expiresAt: row.expires_at || null,
      connectedEmail: row.connected_email || '',
      connectedName: row.connected_name || '',
      grantedScopes: row.granted_scopes || '',
      updatedAt: row.updated_at,
    };
  }

  function save({
    provider = 'google_drive',
    accessToken = '',
    refreshToken = '',
    expiresAt = null,
    connectedEmail = '',
    connectedName = '',
    grantedScopes = '',
  }) {
    upsertStmt.run(
      provider,
      encryptToken(accessToken, key),
      encryptToken(refreshToken, key),
      expiresAt || null,
      String(connectedEmail || ''),
      String(connectedName || ''),
      String(grantedScopes || ''),
      nowIso()
    );
    return get(provider);
  }

  function clear(provider = 'google_drive') {
    deleteStmt.run(provider);
  }

  return { get, save, clear };
}

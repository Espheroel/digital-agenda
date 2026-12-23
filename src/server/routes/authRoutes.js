import crypto from 'node:crypto';
import {
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildSessionCookie,
  parseCookies,
  shouldUseSecureCookie,
} from '../../auth-db/index.js';
import { getPublicConfig } from '../../config/env.js';
import { HttpError, readJsonBody, sendJson } from '../httpUtils.js';

const OAUTH_STATE_COOKIE = 'ajanda_oauth_state';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildStateCookie(state, config) {
  const parts = [
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=600',
  ];
  if (shouldUseSecureCookie(config)) parts.push('Secure');
  return parts.join('; ');
}

function buildClearStateCookie(config) {
  const parts = [
    `${OAUTH_STATE_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (shouldUseSecureCookie(config)) parts.push('Secure');
  return parts.join('; ');
}

function renderOAuthPage({ title, heading, message, ok = true }) {
  const accent = ok ? '#059669' : '#dc2626';
  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin:0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#f4f6fb; color:#0f172a; display:grid; place-items:center; min-height:100vh; padding:24px; }
    .card { max-width:520px; width:100%; background:#fff; border:1px solid #e2e8f0; border-radius:16px; padding:28px; box-shadow:0 10px 25px -10px rgba(15,23,42,.12); }
    .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:600; color:#fff; background:${accent}; margin-bottom:12px; }
    h1 { margin:0 0 8px; font-size:20px; }
    p { margin:0 0 18px; color:#475569; line-height:1.5; font-size:14px; }
    .actions { display:flex; gap:10px; flex-wrap:wrap; }
    a.btn { display:inline-block; padding:9px 14px; border-radius:8px; text-decoration:none; font-weight:600; font-size:13px; background:#2563eb; color:#fff; }
    a.btn.sec { background:#f1f5f9; color:#0f172a; border:1px solid #cbd5e1; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${ok ? 'Bağlantı Başarılı' : 'Bağlantı Hatası'}</span>
    <h1>${escapeHtml(heading)}</h1>
    <p>${message}</p>
    <div class="actions">
      <a class="btn" href="/">Uygulamaya Dön</a>
      ${ok ? '<a class="btn sec" href="/api/drive/files">Ortak Klasörü Gör (JSON)</a>' : '<a class="btn sec" href="/api/auth/login">Tekrar Dene</a>'}
    </div>
  </div>
</body>
</html>`;
}

export function registerAuthRoutes({ authDb, config, driveService, recordActivity }) {
  async function ensureSessionForOAuthUser(connectedEmail, connectedName) {
    const email = String(connectedEmail || '').trim().toLowerCase();
    if (!email) {
      // Security: never auto-issue a session for an arbitrary existing account when email is unresolved
      return null;
    }

    const existingUsers = await authDb.auth.listUsers();
    const matched = existingUsers.find((u) => u.email.toLowerCase() === email);
    if (matched) {
      if (authDb.auth.createSessionForUser) {
        const session = await authDb.auth.createSessionForUser(matched.id);
        return { user: matched, token: session.token };
      }
      return createDirectSessionCookie(matched);
    }

    // Respect optional TEAM_ALLOWED_EMAILS allowlist
    if (
      Array.isArray(config.teamAllowedEmails) &&
      config.teamAllowedEmails.length > 0 &&
      !config.teamAllowedEmails.includes(email)
    ) {
      return null;
    }

    try {
      const randomPwd = crypto.randomBytes(18).toString('base64url');
      const created = await authDb.auth.registerUser({
        name: connectedName || email.split('@')[0],
        email,
        password: randomPwd,
        role: 'Google Drive Bağlı Üye',
      });
      return { user: created.user, token: created.token };
    } catch {
      return null;
    }
  }

  function createDirectSessionCookie(targetUser) {
    // Issue a real session token in SQLite sessions table without needing a password
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + (config.sessionTtlHours || 168) * 3600 * 1000
    ).toISOString();
    authDb.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
      )
      .run(tokenHash, targetUser.id, expiresAt, createdAt);
    return { user: targetUser, token };
  }

  return async function handleAuthRoutes({ req, res, pathname, method, url, user }) {
    // -------------------------------------------------------------------------
    // Google OAuth 2.0 Login & Callback (Public)
    //   GET /api/auth/login    -> 302 to Google Consent Screen
    //   GET /api/auth/callback -> exchanges code, persists tokens, sets session
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/auth/login') {
      const { authUrl, state } = driveService.startOAuthFlow(user);
      const stateCookie = buildStateCookie(state, config);
      if (url.searchParams.get('format') === 'json') {
        sendJson(res, 200, { authUrl }, { 'Set-Cookie': stateCookie });
        return true;
      }
      res.writeHead(302, {
        Location: authUrl,
        'Set-Cookie': stateCookie,
        'Cache-Control': 'no-store',
      });
      res.end();
      return true;
    }

    if (method === 'GET' && pathname === '/api/auth/callback') {
      const cookies = parseCookies(req);
      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        res.writeHead(400, {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': buildClearStateCookie(config),
          'Cache-Control': 'no-store',
        });
        res.end(
          renderOAuthPage({
            title: 'OAuth İptal Edildi',
            heading: 'Google OAuth 2.0 Yetkilendirmesi Tamamlanamadı',
            message: `Google tarafından döndürülen hata: <strong>${escapeHtml(oauthError)}</strong>`,
            ok: false,
          })
        );
        return true;
      }

      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const cookieState = cookies[OAUTH_STATE_COOKIE] || '';
      if (!cookieState || !state || cookieState !== state) {
        res.writeHead(400, {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': buildClearStateCookie(config),
          'Cache-Control': 'no-store',
        });
        res.end(
          renderOAuthPage({
            title: 'State Doğrulama Hatası',
            heading: 'OAuth 2.0 Güvenlik Doğrulaması Başarısız',
            message: 'CSRF state çerezi eksik veya eşleşmedi. Lütfen bağlantıyı tekrar başlatın.',
            ok: false,
          })
        );
        return true;
      }

      let result;
      try {
        result = await driveService.completeOAuthFlow({ code, state, user });
      } catch (err) {
        const accept = String(req.headers.accept || '');
        if (!accept.includes('application/json')) {
          const codeLabel = escapeHtml(err.code || 'DRIVE_AUTH_FAILED');
          const reasonLabel = err.googleReason
            ? ` / <code>${escapeHtml(err.googleReason)}</code>`
            : '';
          const missingList =
            Array.isArray(err.details?.missingEnvKeys) && err.details.missingEnvKeys.length > 0
              ? `<br/><br/><strong>Eksik env anahtarları:</strong> <code>${escapeHtml(
                  err.details.missingEnvKeys.join(', ')
                )}</code>`
              : '';
          const warnList =
            Array.isArray(err.details?.formatWarnings) && err.details.formatWarnings.length > 0
              ? `<br/><br/><strong>Format uyarısı:</strong> ${escapeHtml(
                  err.details.formatWarnings.join(' ')
                )}`
              : '';
          res.writeHead(err.httpStatus || 401, {
            'Content-Type': 'text/html; charset=utf-8',
            'Set-Cookie': buildClearStateCookie(config),
            'Cache-Control': 'no-store',
          });
          res.end(
            renderOAuthPage({
              title: 'OAuth Token Hatası',
              heading: 'Google OAuth 2.0 Token Alınamadı',
              message: `<strong>${codeLabel}</strong>${reasonLabel}<br/>${escapeHtml(
                err.userMessage || err.message
              )}${missingList}${warnList}`,
              ok: false,
            })
          );
          return true;
        }
        throw err;
      }
      const setCookies = [buildClearStateCookie(config)];

      let sessionIssued = Boolean(user);
      if (!user) {
        const issued = await ensureSessionForOAuthUser(result.connectedEmail, result.connectedName);
        if (issued?.token) {
          setCookies.push(buildSessionCookie(issued.token, config));
          sessionIssued = true;
        }
      }

      const emailText = result.connectedEmail
        ? ` Bağlı hesap: <strong>${escapeHtml(result.connectedEmail)}</strong>.`
        : '';
      const tokenText = result.receivedRefreshToken
        ? ' Access token ve refresh token veritabanı <code>oauth_tokens</code> tablosuna şifreli olarak kaydedildi.'
        : ' Access token veritabanı <code>oauth_tokens</code> tablosuna şifreli olarak kaydedildi (mevcut refresh token korundu).';
      const sessionNote = sessionIssued
        ? ''
        : ' Güvenlik nedeniyle otomatik oturum açılmadı; lütfen ana ekrandan ekip hesabınızla giriş yapın.';

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': setCookies,
        'Cache-Control': 'no-store',
      });
      res.end(
        renderOAuthPage({
          title: 'Google Drive Bağlandı',
          heading: 'Google Drive OAuth 2.0 Bağlantısı Hazır',
          message: `Sunucu taraflı Drive proxy artık canlı Google Drive API v3 modunda.${emailText}${tokenText}${sessionNote}`,
          ok: true,
        })
      );
      return true;
    }

    // -------------------------------------------------------------------------
    // Local Team Session Routes
    // -------------------------------------------------------------------------
    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (config.teamInviteCode) {
        const provided = String(body.inviteCode || body.invite_code || '').trim();
        if (!provided || provided !== config.teamInviteCode) {
          throw new HttpError('Geçersiz veya eksik ekip davet kodu.', 403, 'INVALID_INVITE_CODE');
        }
      }
      if (
        Array.isArray(config.teamAllowedEmails) &&
        config.teamAllowedEmails.length > 0 &&
        !config.teamAllowedEmails.includes(email)
      ) {
        throw new HttpError(
          'Bu e-posta adresi ekip kayıt izin listesinde (TEAM_ALLOWED_EMAILS) yer almıyor.',
          403,
          'EMAIL_NOT_ALLOWED'
        );
      }

      const { user: createdUser, token } = await authDb.auth.registerUser(body);
      await recordActivity({
        projectId: null,
        actor: createdUser,
        action: 'user_register',
        entityType: 'user',
        entityId: createdUser.id,
        summary: `${createdUser.name} ekibe katıldı.`,
        meta: { email: createdUser.email, role: createdUser.role },
      });
      sendJson(
        res,
        201,
        { user: createdUser, config: getPublicConfig(config) },
        { 'Set-Cookie': buildSessionCookie(token, config) }
      );
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(req);
      const { user: loggedIn, token } = await authDb.auth.loginUser(body);
      await recordActivity({
        projectId: null,
        actor: loggedIn,
        action: 'user_login',
        entityType: 'user',
        entityId: loggedIn.id,
        summary: `${loggedIn.name} oturum açtı.`,
      });
      sendJson(
        res,
        200,
        { user: loggedIn, config: getPublicConfig(config) },
        { 'Set-Cookie': buildSessionCookie(token, config) }
      );
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const cookies = parseCookies(req);
      await authDb.auth.logoutByToken(cookies[SESSION_COOKIE_NAME]);
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearSessionCookie(config) });
      return true;
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      if (!user) {
        sendJson(res, 401, {
          error: { code: 'UNAUTHORIZED', message: 'Oturum açmanız gerekiyor.' },
          config: getPublicConfig(config),
        });
        return true;
      }
      sendJson(res, 200, { user, config: getPublicConfig(config) });
      return true;
    }

    if (method === 'GET' && pathname === '/api/team') {
      if (!user) return false;
      sendJson(res, 200, { team: await authDb.auth.listUsers() });
      return true;
    }

    const teamMemberMatch = pathname.match(/^\/api\/team\/([^/]+)$/);
    if (teamMemberMatch && method === 'PATCH') {
      if (!user) return false;
      const targetId = decodeURIComponent(teamMemberMatch[1]);
      const body = await readJsonBody(req);
      const updated = await authDb.auth.updateUserProfile(targetId, {
        role: body.role,
        avatarColor: body.avatarColor,
        name: body.name,
      });
      if (!updated) throw new HttpError('Ekip üyesi bulunamadı.', 404, 'USER_NOT_FOUND');
      await recordActivity({
        projectId: null,
        actor: user,
        action: 'user_update',
        entityType: 'user',
        entityId: updated.id,
        summary: `${updated.name} rolü "${updated.role}" olarak güncellendi.`,
        meta: { role: updated.role },
      });
      sendJson(res, 200, { member: updated });
      return true;
    }

    return false;
  };
}

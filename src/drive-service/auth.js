import { DRIVE_ERROR_CODES, DriveError } from './errors.js';

const GOOGLE_AUTH_URI = 'https://accounts.google.com/o/oauth2/v2/auth';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const TOKEN_INFO_URI = 'https://oauth2.googleapis.com/tokeninfo';
const DRIVE_ABOUT_URI = 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)';

function maskClientId(clientId) {
  if (!clientId) return null;
  const trimmed = String(clientId).trim();
  if (trimmed.length <= 14) return `${trimmed.slice(0, 4)}…`;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-14)}`;
}

/**
 * Backend-only Google OAuth 2.0 authentication manager.
 * Compatible with Google Cloud organizations enforcing iam.disableServiceAccountKeyCreation.
 * Supports:
 *   1) GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REFRESH_TOKEN (or GOOGLE_OAUTH_* aliases)
 *   2) Persistent SQLite oauth_tokens populated by GET /api/auth/login -> GET /api/auth/callback
 *   3) Per-request user session access_token (stored strictly server-side)
 */
export function createOAuthDriveAuth(driveConfig, { fetchFn = fetch, oauthTokensRepo = null } = {}) {
  const clientId = String(driveConfig.oauthClientId || '').trim();
  const clientSecret = String(driveConfig.oauthClientSecret || '').trim();
  const envRefreshToken = String(driveConfig.oauthRefreshToken || '').trim();
  const redirectUri = String(driveConfig.oauthRedirectUri || '').trim();
  const tokenUri = String(driveConfig.oauthTokenUri || DEFAULT_TOKEN_URI).trim();
  const scopes = String(driveConfig.scopes || 'https://www.googleapis.com/auth/drive').trim();

  let runtimeRefreshToken = '';
  let tokenCache = { accessToken: null, expiresAtMs: 0 };
  const sessionTokens = new Map(); // userId -> { accessToken, expiresAtMs }
  let inflightPromise = null;
  let lastError = null;

  function getPersistedRow() {
    if (!oauthTokensRepo) return null;
    try {
      return oauthTokensRepo.get('google_drive');
    } catch {
      return null;
    }
  }

  function activeRefreshToken() {
    if (envRefreshToken) return envRefreshToken;
    const persisted = getPersistedRow();
    if (persisted?.refreshToken) return persisted.refreshToken;
    return runtimeRefreshToken || '';
  }

  function hasPersistedConnection() {
    const persisted = getPersistedRow();
    return Boolean(persisted && (persisted.refreshToken || persisted.accessToken));
  }

  function hasClientCredentials() {
    return Boolean(clientId && clientSecret);
  }

  function getSessionTokenEntry(userId) {
    if (!userId) return null;
    const entry = sessionTokens.get(userId);
    if (!entry) return null;
    if (entry.expiresAtMs > 0 && entry.expiresAtMs <= Date.now()) {
      sessionTokens.delete(userId);
      return null;
    }
    return entry;
  }

  function storeSessionToken(userId, accessToken, expiresInSec = 3600) {
    if (!userId || !accessToken) return;
    sessionTokens.set(userId, {
      accessToken,
      expiresAtMs: Date.now() + Math.max(60, Number(expiresInSec) - 120) * 1000,
    });
  }

  function clearSessionToken(userId) {
    if (userId) sessionTokens.delete(userId);
  }

  function invalidateAccessToken() {
    tokenCache = { accessToken: null, expiresAtMs: 0 };
  }

  async function fetchTokenInfo(accessToken) {
    if (!accessToken) return { email: '', scope: '' };
    try {
      const res = await fetchFn(TOKEN_INFO_URI, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ access_token: accessToken }).toString(),
        signal: AbortSignal.timeout(driveConfig.requestTimeoutMs || 15_000),
      });
      if (!res.ok) return { email: '', scope: '' };
      const data = await res.json().catch(() => ({}));
      return {
        email: String(data?.email || '').trim(),
        scope: String(data?.scope || '').trim(),
      };
    } catch {
      return { email: '', scope: '' };
    }
  }

  async function fetchConnectedGoogleUser(accessToken) {
    try {
      const res = await fetchFn(DRIVE_ABOUT_URI, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(driveConfig.requestTimeoutMs || 15_000),
      });
      if (!res.ok) return { email: '', name: '' };
      const data = await res.json().catch(() => ({}));
      return {
        email: String(data?.user?.emailAddress || '').trim(),
        name: String(data?.user?.displayName || '').trim(),
      };
    } catch {
      return { email: '', name: '' };
    }
  }

  function inspectOAuthEnv({ requireRefreshToken = false } = {}) {
    const missingEnvKeys = [];
    const formatWarnings = [];

    if (!clientId) missingEnvKeys.push('GOOGLE_CLIENT_ID');
    if (!clientSecret) missingEnvKeys.push('GOOGLE_CLIENT_SECRET');
    if (!redirectUri) missingEnvKeys.push('GOOGLE_REDIRECT_URI');
    if (requireRefreshToken && !activeRefreshToken()) {
      missingEnvKeys.push('GOOGLE_REFRESH_TOKEN');
    }

    if (clientId) {
      if (/\s|["']/.test(clientId)) {
        formatWarnings.push('GOOGLE_CLIENT_ID içinde boşluk veya tırnak karakteri var.');
      } else if (!clientId.endsWith('.apps.googleusercontent.com')) {
        formatWarnings.push(
          'GOOGLE_CLIENT_ID genellikle ".apps.googleusercontent.com" ile biter.'
        );
      }
    }

    if (clientSecret) {
      if (/\s|["']/.test(clientSecret)) {
        formatWarnings.push('GOOGLE_CLIENT_SECRET içinde boşluk veya tırnak karakteri var.');
      } else if (!clientSecret.startsWith('GOCSPX-')) {
        formatWarnings.push(
          `GOOGLE_CLIENT_SECRET "GOCSPX-" ile başlamıyor (uzunluk: ${clientSecret.length}); kopyalama sırasında başına/sonuna fazladan karakter eklenmiş olabilir.`
        );
      }
    }

    return { missingEnvKeys, formatWarnings };
  }

  async function requestToken(params, failMessage) {
    const diag = inspectOAuthEnv({ requireRefreshToken: params.grant_type === 'refresh_token' });
    const body = new URLSearchParams(params);
    let res;
    try {
      res = await fetchFn(tokenUri, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(driveConfig.requestTimeoutMs || 15_000),
      });
    } catch (networkErr) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE,
        httpStatus: 503,
        userMessage: 'Google OAuth 2.0 sunucusuna ulaşılamadı.',
        retryable: true,
        details: { error: networkErr.message },
      });
    }

    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.access_token) {
      const reason = payload.error || 'oauth_error';
      const missingText =
        diag.missingEnvKeys.length > 0
          ? ` Eksik env anahtarları: ${diag.missingEnvKeys.join(', ')}.`
          : '';
      const warningText =
        diag.formatWarnings.length > 0 ? ` Format uyarısı: ${diag.formatWarnings.join(' ')}` : '';
      const hint =
        reason === 'invalid_grant'
          ? ' Refresh token veya authorization code süresi dolmuş/iptal edilmiş olabilir; /api/auth/login ile yeniden bağlanın.'
          : reason === 'invalid_client'
            ? ' GOOGLE_CLIENT_ID veya GOOGLE_CLIENT_SECRET değerini kontrol edin (client_secret_post ile gönderildi).'
            : reason === 'redirect_uri_mismatch'
              ? ' GOOGLE_REDIRECT_URI Google Cloud Console "Authorized redirect URIs" ile birebir aynı olmalıdır.'
              : '';

      console.error('[drive-oauth] Token exchange failed', {
        reason,
        httpStatus: res.status,
        grantType: params.grant_type || 'unknown',
        authMethod: 'client_secret_post',
        contentType: 'application/x-www-form-urlencoded',
        missingEnvKeys: diag.missingEnvKeys,
        formatWarnings: diag.formatWarnings,
        clientIdMasked: maskClientId(clientId),
        redirectUri: redirectUri || null,
      });

      const err = new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED,
        httpStatus: 401,
        userMessage: `${failMessage}${hint}${missingText}${warningText}`,
        retryable: false,
        googleReason: reason,
        details: {
          description: payload.error_description || null,
          missingEnvKeys: diag.missingEnvKeys,
          formatWarnings: diag.formatWarnings,
        },
      });
      lastError = err.userMessage;
      throw err;
    }

    lastError = null;
    return payload;
  }

  async function refreshAccessToken() {
    const refreshToken = activeRefreshToken();
    const diag = inspectOAuthEnv({ requireRefreshToken: true });
    if (!hasClientCredentials() || !refreshToken) {
      const missingText = diag.missingEnvKeys.join(', ');
      console.error('[drive-oauth] Missing env keys for refresh_token', {
        missingEnvKeys: diag.missingEnvKeys,
        formatWarnings: diag.formatWarnings,
      });
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_NOT_CONFIGURED,
        httpStatus: 503,
        userMessage: `Google Drive OAuth 2.0 bilgileri eksik (${missingText}). .env.local dosyasını kontrol edin veya /api/auth/login ile bağlanın.`,
        retryable: false,
        details: diag,
      });
    }

    const payload = await requestToken(
      {
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      },
      'Google OAuth 2.0 access token yenilenemedi.'
    );

    const expiresInSec = Number(payload.expires_in) || 3600;
    const expiresAtMs = Date.now() + Math.max(60, expiresInSec - 120) * 1000;
    tokenCache = { accessToken: payload.access_token, expiresAtMs };

    if (oauthTokensRepo) {
      await oauthTokensRepo.save({
        provider: 'google_drive',
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token || '',
        expiresAt: new Date(expiresAtMs).toISOString(),
        grantedScopes: String(payload.scope || '').trim(),
      });
    }
    return tokenCache.accessToken;
  }

  async function getAccessToken({ sessionAccessToken = null, userId = null } = {}) {
    if (sessionAccessToken && String(sessionAccessToken).trim()) {
      return String(sessionAccessToken).trim();
    }

    const userSessionEntry = getSessionTokenEntry(userId);
    if (userSessionEntry) {
      return userSessionEntry.accessToken;
    }

    if (tokenCache.accessToken && tokenCache.expiresAtMs > Date.now()) {
      return tokenCache.accessToken;
    }

    // Check persisted access_token before hitting token endpoint
    const persisted = getPersistedRow();
    if (persisted?.accessToken && persisted.expiresAt) {
      const expiresMs = Date.parse(persisted.expiresAt);
      if (!Number.isNaN(expiresMs) && expiresMs > Date.now()) {
        tokenCache = { accessToken: persisted.accessToken, expiresAtMs: expiresMs };
        return persisted.accessToken;
      }
    }

    if (!inflightPromise) {
      inflightPromise = refreshAccessToken().finally(() => {
        inflightPromise = null;
      });
    }
    return inflightPromise;
  }

  function buildAuthorizationUrl({ state }) {
    if (!hasClientCredentials()) {
      const diag = inspectOAuthEnv({ requireRefreshToken: false });
      console.error('[drive-oauth] Missing env keys for authorization URL', {
        missingEnvKeys: diag.missingEnvKeys,
      });
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_NOT_CONFIGURED,
        httpStatus: 503,
        userMessage: `OAuth akışını başlatmak için eksik env anahtarları: ${diag.missingEnvKeys.join(', ')}.`,
        retryable: false,
        details: diag,
      });
    }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: String(state || ''),
    });
    return `${GOOGLE_AUTH_URI}?${params.toString()}`;
  }

  async function exchangeAuthorizationCode(code, { userId = null } = {}) {
    if (!hasClientCredentials()) {
      const diag = inspectOAuthEnv({ requireRefreshToken: false });
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_NOT_CONFIGURED,
        httpStatus: 503,
        userMessage: `Yetki kodu değişimi için eksik env anahtarları: ${diag.missingEnvKeys.join(', ')}.`,
        retryable: false,
        details: diag,
      });
    }
    const cleanCode = String(code || '').trim();
    if (!cleanCode) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Google OAuth authorization code parametresi eksik.',
        retryable: false,
      });
    }

    const payload = await requestToken(
      {
        code: cleanCode,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      },
      'Google OAuth 2.0 yetkilendirme kodu doğrulanamadı.'
    );

    const expiresInSec = Number(payload.expires_in) || 3600;
    const expiresAtMs = Date.now() + Math.max(60, expiresInSec - 120) * 1000;
    tokenCache = { accessToken: payload.access_token, expiresAtMs };

    if (userId) {
      storeSessionToken(userId, payload.access_token, expiresInSec);
    }
    if (payload.refresh_token && !envRefreshToken) {
      runtimeRefreshToken = payload.refresh_token;
    }

    const googleUser = await fetchConnectedGoogleUser(payload.access_token);
    const tokenInfo =
      !googleUser.email || !payload.scope ? await fetchTokenInfo(payload.access_token) : { email: '', scope: '' };
    const resolvedEmail = googleUser.email || tokenInfo.email || '';
    const resolvedScopes = String(payload.scope || tokenInfo.scope || '').trim();

    if (oauthTokensRepo) {
      await oauthTokensRepo.save({
        provider: 'google_drive',
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token || '',
        expiresAt: new Date(expiresAtMs).toISOString(),
        connectedEmail: resolvedEmail,
        connectedName: googleUser.name,
        grantedScopes: resolvedScopes,
      });
    }

    return {
      connected: true,
      receivedRefreshToken: Boolean(payload.refresh_token),
      expiresInSec,
      connectedEmail: resolvedEmail || null,
      connectedName: googleUser.name || null,
      grantedScopes: resolvedScopes || null,
    };
  }

  async function getDiagnosticContext({ userId = null, resolveIfMissing = false } = {}) {
    let persisted = getPersistedRow();
    let email = persisted?.connectedEmail || '';
    let grantedScopes = persisted?.grantedScopes || '';

    if (resolveIfMissing && (!email || !grantedScopes)) {
      const candidateToken =
        getSessionTokenEntry(userId)?.accessToken ||
        tokenCache.accessToken ||
        persisted?.accessToken ||
        '';
      if (candidateToken) {
        const info = await fetchTokenInfo(candidateToken);
        if (info.email && !email) email = info.email;
        if (info.scope && !grantedScopes) grantedScopes = info.scope;
        if (oauthTokensRepo && (info.email || info.scope)) {
          await oauthTokensRepo.save({
            provider: 'google_drive',
            connectedEmail: info.email,
            grantedScopes: info.scope,
          });
          persisted = getPersistedRow();
        }
      }
    }

    return {
      connectedEmail: email || null,
      grantedScopes: grantedScopes || null,
      configuredScopes: scopes,
      authType: 'oauth2',
      clientIdMasked: maskClientId(clientId),
    };
  }

  /**
   * Safe metadata only — never exposes client_secret, refresh_token, or access_token.
   */
  function getSafeSummary({ userId = null } = {}) {
    const clientOk = hasClientCredentials();
    const persisted = getPersistedRow();
    const hasPersisted = Boolean(persisted && (persisted.refreshToken || persisted.accessToken));
    const hasRefresh = Boolean(activeRefreshToken());
    const hasSession = Boolean(getSessionTokenEntry(userId) || sessionTokens.size > 0);
    const configured = (clientOk && hasRefresh) || hasPersisted || hasSession;

    let source = null;
    if (hasPersisted) source = 'db:oauth_tokens';
    else if (envRefreshToken && clientOk) source = 'env:GOOGLE_REFRESH_TOKEN';
    else if (runtimeRefreshToken && clientOk) source = 'oauth:runtime-refresh-token';
    else if (hasSession) source = 'oauth:session-access-token';

    let error = lastError;
    if (!error && !clientOk && driveConfig.mode === 'live') {
      error = 'GOOGLE_CLIENT_ID ve GOOGLE_CLIENT_SECRET henüz tanımlanmadı.';
    } else if (!error && clientOk && !configured && driveConfig.mode === 'live') {
      error =
        'Henüz Google Drive OAuth 2.0 yetkilendirmesi yapılmadı. /api/auth/login üzerinden bağlanın.';
    }

    const diag = inspectOAuthEnv({ requireRefreshToken: !hasPersisted && !hasSession });
    return {
      configured,
      authType: 'oauth2',
      oauthClientConfigured: clientOk,
      hasRefreshToken: hasRefresh,
      hasPersistedToken: hasPersisted,
      hasSessionToken: hasSession,
      connectedEmail: persisted?.connectedEmail || null,
      grantedScopes: persisted?.grantedScopes || null,
      clientIdMasked: maskClientId(clientId),
      redirectUri: redirectUri || null,
      missingEnvKeys: diag.missingEnvKeys,
      formatWarnings: diag.formatWarnings,
      source,
      error: error || null,
    };
  }

  return {
    getAccessToken,
    invalidateAccessToken,
    storeSessionToken,
    clearSessionToken,
    hasPersistedConnection,
    buildAuthorizationUrl,
    exchangeAuthorizationCode,
    getDiagnosticContext,
    getSafeSummary,
  };
}

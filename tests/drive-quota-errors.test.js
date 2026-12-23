import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIVE_ERROR_CODES,
  DriveError,
  classifyGoogleDriveError,
  validateDriveId,
} from '../src/drive-service/errors.js';
import { FolderListCache, RateLimiter, withDriveRetry } from '../src/drive-service/quota.js';

describe('drive error classification', () => {
  it('validates Drive IDs and blocks query injection characters', () => {
    assert.equal(validateDriveId('1AbC_dEf-123456'), '1AbC_dEf-123456');
    assert.throws(() => validateDriveId("' or trashed=true --"), DriveError);
    assert.throws(() => validateDriveId('ab'), DriveError);
  });

  it('maps 401 to non-retryable DRIVE_AUTH_FAILED', () => {
    const err = classifyGoogleDriveError({ status: 401 });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_AUTH_FAILED);
    assert.equal(err.retryable, false);
  });

  it('maps 403 insufficientFilePermissions with OAuth 2.0 sharing hint', () => {
    const err = classifyGoogleDriveError({
      status: 403,
      targetType: 'folder',
      body: { error: { errors: [{ reason: 'insufficientFilePermissions' }] } },
    });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_PERMISSION_DENIED);
    assert.equal(err.retryable, false);
    assert.match(err.userMessage, /OAuth 2\.0/);
  });

  it('maps 403 accessNotConfigured to DRIVE_API_NOT_ENABLED', () => {
    const err = classifyGoogleDriveError({
      status: 403,
      targetType: 'folder',
      body: { error: { errors: [{ reason: 'accessNotConfigured' }], message: 'Google Drive API has not been used in project 523225230756' } },
    });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_API_NOT_ENABLED);
    assert.equal(err.httpStatus, 403);
    assert.match(err.userMessage, /Google Drive API/);
  });

  it('maps 403 insufficientPermissions to DRIVE_INSUFFICIENT_SCOPE', () => {
    const err = classifyGoogleDriveError({
      status: 403,
      body: { error: { errors: [{ reason: 'insufficientPermissions' }] } },
    });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_INSUFFICIENT_SCOPE);
    assert.equal(err.httpStatus, 403);
    assert.match(err.userMessage, /scope/i);
  });

  it('maps 403 storageQuotaExceeded to Shared Drive guidance', () => {
    const err = classifyGoogleDriveError({
      status: 403,
      body: { error: { errors: [{ reason: 'storageQuotaExceeded' }] } },
    });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_STORAGE_QUOTA_EXCEEDED);
    assert.equal(err.retryable, false);
    assert.match(err.userMessage, /Shared Drive|Ortak Drive/i);
  });

  it('maps 403 dailyLimitExceeded to non-retryable daily quota error', () => {
    const err = classifyGoogleDriveError({
      status: 403,
      body: { error: { errors: [{ reason: 'dailyLimitExceeded' }] } },
    });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_DAILY_QUOTA_EXCEEDED);
    assert.equal(err.retryable, false);
  });

  it('maps 429 with Retry-After to retryable DRIVE_RATE_LIMITED', () => {
    const err = classifyGoogleDriveError({
      status: 429,
      headers: { 'retry-after': '2' },
    });
    assert.equal(err.code, DRIVE_ERROR_CODES.DRIVE_RATE_LIMITED);
    assert.equal(err.retryable, true);
    assert.equal(err.retryAfterMs, 2000);
  });

  it('maps 404 folder/file properly and 503 as retryable', () => {
    assert.equal(
      classifyGoogleDriveError({ status: 404, targetType: 'folder' }).code,
      DRIVE_ERROR_CODES.DRIVE_FOLDER_NOT_FOUND
    );
    assert.equal(
      classifyGoogleDriveError({ status: 404, targetType: 'file' }).code,
      DRIVE_ERROR_CODES.DRIVE_FILE_NOT_FOUND
    );
    const unavailable = classifyGoogleDriveError({ status: 503 });
    assert.equal(unavailable.code, DRIVE_ERROR_CODES.DRIVE_UPSTREAM_UNAVAILABLE);
    assert.equal(unavailable.retryable, true);
  });
});

describe('drive quota, retry, and cache helpers', () => {
  it('enforces sliding-window rate limit', () => {
    let now = 1_000;
    const limiter = new RateLimiter({ limitPerMinute: 2, nowFn: () => now });
    limiter.consume();
    limiter.consume();
    assert.throws(
      () => limiter.consume(),
      (err) => err instanceof DriveError && err.code === DRIVE_ERROR_CODES.DRIVE_RATE_LIMITED
    );
    now += 61_000;
    limiter.consume();
    assert.equal(limiter.getSnapshot().usedInLastMinute, 1);
  });

  it('retries retryable errors with exponential backoff and stops on success', async () => {
    const delays = [];
    let calls = 0;
    const result = await withDriveRetry(
      async () => {
        calls += 1;
        if (calls < 3) {
          throw new DriveError({
            code: DRIVE_ERROR_CODES.DRIVE_RATE_LIMITED,
            httpStatus: 429,
            retryable: true,
          });
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 100,
        maxDelayMs: 1000,
        randomFn: () => 0,
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      }
    );
    assert.equal(result, 'ok');
    assert.equal(calls, 3);
    assert.deepEqual(delays, [100, 200]);
  });

  it('does not retry non-retryable errors', async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        withDriveRetry(
          async () => {
            calls += 1;
            throw new DriveError({
              code: DRIVE_ERROR_CODES.DRIVE_PERMISSION_DENIED,
              httpStatus: 403,
              retryable: false,
            });
          },
          { maxRetries: 4, sleepFn: async () => {} }
        ),
      (err) => err.code === DRIVE_ERROR_CODES.DRIVE_PERMISSION_DENIED
    );
    assert.equal(calls, 1);
  });

  it('caches folder listings and invalidates on write', () => {
    let now = 5_000;
    const cache = new FolderListCache({ ttlMs: 10_000, nowFn: () => now });
    cache.set('fld_1', [{ id: '1' }]);
    assert.deepEqual(cache.get('fld_1'), [{ id: '1' }]);
    cache.invalidate('fld_1');
    assert.equal(cache.get('fld_1'), null);

    cache.set('fld_2', [{ id: '2' }]);
    now += 10_001;
    assert.equal(cache.get('fld_2'), null);
  });
});

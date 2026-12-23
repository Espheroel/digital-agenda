import { DRIVE_ERROR_CODES, DriveError } from './errors.js';

export class RateLimiter {
  constructor({ limitPerMinute = 45, nowFn = () => Date.now() } = {}) {
    this.limitPerMinute = Math.max(1, limitPerMinute);
    this.windowMs = 60_000;
    this.nowFn = nowFn;
    this.timestamps = [];
  }

  prune(now) {
    const cutoff = now - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
  }

  consume() {
    const now = this.nowFn();
    this.prune(now);

    if (this.timestamps.length >= this.limitPerMinute) {
      const oldest = this.timestamps[0];
      const retryAfterMs = Math.max(250, this.windowMs - (now - oldest));
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_RATE_LIMITED,
        httpStatus: 429,
        userMessage: `Uygulama içi Drive kota koruması devreye girdi (dakikada en fazla ${this.limitPerMinute} istek). Lütfen kısa süre sonra tekrar deneyin.`,
        retryable: true,
        retryAfterMs,
        googleReason: 'localRateLimitExceeded',
      });
    }

    this.timestamps.push(now);
  }

  getSnapshot() {
    const now = this.nowFn();
    this.prune(now);
    return {
      limitPerMinute: this.limitPerMinute,
      usedInLastMinute: this.timestamps.length,
      remainingInLastMinute: Math.max(0, this.limitPerMinute - this.timestamps.length),
    };
  }
}

export class FolderListCache {
  constructor({ ttlMs = 10_000, nowFn = () => Date.now() } = {}) {
    this.ttlMs = Math.max(0, ttlMs);
    this.nowFn = nowFn;
    this.store = new Map();
  }

  get(folderId) {
    if (this.ttlMs === 0) return null;
    const entry = this.store.get(folderId);
    if (!entry) return null;
    if (entry.expiresAt <= this.nowFn()) {
      this.store.delete(folderId);
      return null;
    }
    return entry.data;
  }

  set(folderId, data) {
    if (this.ttlMs === 0) return;
    this.store.set(folderId, {
      data,
      expiresAt: this.nowFn() + this.ttlMs,
    });
  }

  invalidate(folderId) {
    if (!folderId) {
      this.store.clear();
      return;
    }
    this.store.delete(folderId);
  }

  size() {
    return this.store.size;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withDriveRetry(
  operation,
  {
    maxRetries = 4,
    baseDelayMs = 500,
    maxDelayMs = 10_000,
    sleepFn = defaultSleep,
    randomFn = Math.random,
    onRetry = null,
  } = {}
) {
  let attempt = 0;
  while (true) {
    try {
      return await operation(attempt);
    } catch (err) {
      const isRetryable = err instanceof DriveError ? err.retryable : false;
      if (!isRetryable || attempt >= maxRetries) {
        throw err;
      }

      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jitter = Math.floor(randomFn() * Math.min(250, Math.max(50, expDelay * 0.25)));
      const headerDelay =
        typeof err.retryAfterMs === 'number' && err.retryAfterMs >= 0
          ? Math.min(maxDelayMs, err.retryAfterMs)
          : null;
      const delayMs = headerDelay !== null ? Math.max(headerDelay, 50) : Math.min(maxDelayMs, expDelay + jitter);

      attempt += 1;
      if (typeof onRetry === 'function') {
        onRetry({ attempt, delayMs, error: err });
      }
      await sleepFn(delayMs);
    }
  }
}

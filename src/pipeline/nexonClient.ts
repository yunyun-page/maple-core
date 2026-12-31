import {
  DEFAULT_FETCH_TIMEOUT_MS,
  NEXON_MAINTENANCE_ERROR_CODE,
  NexonApiError,
} from "./nexonApi";

export const NEXON_RATE_LIMIT_ERROR_CODE = "OPENAPI00007";

export function isHttpsUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export function isRateLimitError(err: unknown): boolean {
  if (err instanceof NexonApiError) {
    return (
      err.status === 429 || err.errorCode === NEXON_RATE_LIMIT_ERROR_CODE
    );
  }
  return false;
}

export function isMaintenanceOrQuotaStopError(err: unknown): boolean {
  if (err instanceof NexonApiError) {
    return (
      err.status === 429 ||
      err.errorCode === NEXON_RATE_LIMIT_ERROR_CODE ||
      err.errorCode === NEXON_MAINTENANCE_ERROR_CODE
    );
  }
  return false;
}

interface NexonErrorBody {
  error?: {
    name?: string;
    message?: string;
  };
}

export class PoliteRateLimiter {
  private readonly minIntervalMs: number;
  private nextAllowedMs = 0;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    maxRequestsPerSecond: number,
    sleepImpl: (ms: number) => Promise<void>,
  ) {
    const safeRps = Math.max(0.5, maxRequestsPerSecond);
    this.minIntervalMs = Math.ceil(1000 / safeRps);
    this.sleep = sleepImpl;
  }

  async waitTurn(): Promise<void> {
    const now = Date.now();
    const scheduled = Math.max(now, this.nextAllowedMs);
    this.nextAllowedMs = scheduled + this.minIntervalMs;
    const delay = scheduled - now;
    if (delay > 0) {
      await this.sleep(delay);
    }
  }
}

export async function fetchNexonJsonWithBackoff<T>(params: {
  endpoint: string;
  apiKey: string;
  limiter: PoliteRateLimiter;
  fetchImpl: typeof fetch;
  sleepImpl: (ms: number) => Promise<void>;
  maxRetries: number;
  baseBackoffMs: number;
}): Promise<T> {
  const {
    endpoint,
    apiKey,
    limiter,
    fetchImpl,
    sleepImpl,
    maxRetries,
    baseBackoffMs,
  } = params;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await limiter.waitTurn();

    const res = await fetchImpl(endpoint, {
      headers: {
        "x-nxopen-api-key": apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
    });

    if (res.ok) {
      return (await res.json()) as T;
    }

    let errorCode: string | undefined;
    let errorMessage: string | undefined;
    try {
      const body = (await res.json()) as NexonErrorBody;
      if (body?.error?.name) errorCode = body.error.name;
      if (body?.error?.message) errorMessage = body.error.message;
    } catch {
      // ignore non-JSON body
    }

    const apiError = new NexonApiError({
      status: res.status,
      endpoint,
      errorCode,
      errorMessage,
    });
    lastError = apiError;

    const retryable =
      isRateLimitError(apiError) ||
      (res.status >= 500 && res.status < 600);

    if (!retryable || attempt >= maxRetries) {
      throw apiError;
    }

    const retryAfterHeader = res.headers.get("retry-after");
    const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const backoffMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.ceil(retryAfterSec * 1000)
        : baseBackoffMs * 2 ** attempt;
    await sleepImpl(backoffMs);
  }

  throw lastError;
}

import { AIError } from "./types";

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reintenta errores transitorios (429, 5xx, red) con backoff exponencial y jitter. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseDelayMs ?? 500;
  const max = opts.maxDelayMs ?? 20_000;
  const sleep = opts.sleep ?? defaultSleep;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof AIError ? e.retryable : e instanceof TypeError; // TypeError = fallo de red en fetch
      if (!retryable || attempt === retries) throw e;
      const hinted = e instanceof AIError ? e.retryAfterMs : undefined;
      const delay = hinted ?? Math.min(max, base * 2 ** attempt) * (0.5 + Math.random() / 2);
      await sleep(delay);
    }
  }
  throw lastErr;
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

export function parseRetryAfter(h: string | null): number | undefined {
  if (!h) return undefined;
  const s = Number(h);
  if (Number.isFinite(s)) return Math.min(60_000, s * 1000);
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, Math.min(60_000, d - Date.now())) : undefined;
}

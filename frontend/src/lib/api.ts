import type { BatchScanItem, CheckCatalog, SeoReport } from '../types/seo';

const SCAN_TIMEOUT_MS = 60_000;
const BATCH_TIMEOUT_MS = 180_000;

const TIMED_OUT = 'The site did not answer in time.';

/**
 * Failures are classified here, once, so the interface can render a written
 * card per class instead of printing whatever string came back. Every path
 * below produces one of these kinds, which means a raw "fetch failed" from the
 * upstream site can never reach the screen.
 */
export type ApiErrorKind =
  | 'cancelled'
  | 'unresolvable'
  | 'refused'
  | 'timeout'
  | 'rate-limit'
  | 'busy'
  | 'offline'
  | 'upstream'
  | 'invalid-url'
  | 'too-large'
  | 'server';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  /** The hostname the server named, when it named one. */
  readonly host: string | null;
  /** From Retry-After on a rate limited response, so we can say when to return. */
  readonly retryAfterSeconds: number | null;

  constructor(
    kind: ApiErrorKind,
    message: string,
    extra: { host?: string | null; retryAfterSeconds?: number | null } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.host = extra.host ?? null;
    this.retryAfterSeconds = extra.retryAfterSeconds ?? null;
  }
}

/** True when the caller aborted the request, which is not a failure to report. */
export function isCancelled(error: unknown): boolean {
  return error instanceof ApiError && error.kind === 'cancelled';
}

/** "Could not resolve hostname: example.com" carries the host worth quoting. */
function hostFrom(message: string): string | null {
  const match = message.match(/hostname:\s*(\S+)$/i);
  return match ? match[1] : null;
}

function retryAfterFrom(response: Response): number | null {
  const header = response.headers.get('Retry-After');
  if (!header) return null;
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/**
 * Map a server response onto one failure class. The message the server sent is
 * only ever used to decide the class; the sentence attached here is ours.
 */
function classify(status: number, raw: string, retryAfterSeconds: number | null): ApiError {
  const message = raw.trim();
  const host = hostFrom(message);

  if (status === 429) {
    return new ApiError('rate-limit', 'The scan limit for this connection has been reached.', {
      retryAfterSeconds,
    });
  }
  if (status === 503) {
    return new ApiError('busy', 'Every scan slot is taken right now.', { retryAfterSeconds });
  }
  if (/resolving hostname|could not resolve hostname|not a public domain/i.test(message)) {
    return new ApiError('unresolvable', 'That hostname did not resolve.', { host });
  }
  if (/private or reserved|only ports 80 and 443/i.test(message)) {
    return new ApiError('refused', 'That address is not one the scanner will fetch.', { host });
  }
  if (/took too long|timed out/i.test(message) || status === 504) {
    return new ApiError('timeout', TIMED_OUT, { host });
  }
  if (/larger than|body too large/i.test(message)) {
    return new ApiError('too-large', 'That document is over the size the scanner accepts.');
  }
  if (
    status === 400 &&
    /invalid url|only http and https|embedded credentials|is required|malformed json/i.test(message)
  ) {
    return new ApiError('invalid-url', 'That address could not be read as a web address.');
  }
  if (status === 502) {
    return new ApiError(
      'upstream',
      'The site answered, but not with a page the scanner could read.',
      { host }
    );
  }
  if (status === 400 || status === 404) {
    return new ApiError('invalid-url', 'The scanner rejected that request.');
  }
  return new ApiError('server', 'The scanner stopped partway through that request.');
}

interface PostOptions {
  timeoutMs?: number;
  timeoutMessage?: string;
  /** Threaded from the caller so a running scan can be cancelled for real. */
  signal?: AbortSignal;
}

async function post<T>(path: string, body: unknown, options: PostOptions = {}): Promise<T> {
  const { timeoutMs = SCAN_TIMEOUT_MS, timeoutMessage = TIMED_OUT, signal } = options;

  // One controller carries both the deadline and the caller's cancel, so the
  // two can be told apart afterwards.
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const relay = () => controller.abort();
  signal?.addEventListener('abort', relay);
  if (signal?.aborted) controller.abort();

  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) throw new ApiError('cancelled', 'The scan was cancelled.');
    if (timedOut) throw new ApiError('timeout', timeoutMessage);
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ApiError('timeout', timeoutMessage);
    }
    throw new ApiError('offline', 'The request never reached the scanner.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', relay);
  }

  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    error?: unknown;
    data?: unknown;
  } | null;

  if (signal?.aborted) throw new ApiError('cancelled', 'The scan was cancelled.');

  if (!response.ok || !data?.success) {
    throw classify(
      response.status,
      typeof data?.error === 'string' ? data.error : '',
      retryAfterFrom(response)
    );
  }
  return data.data as T;
}

export interface ScanOptions {
  /** An explicit re-scan skips the five minute cache. */
  noCache?: boolean;
  signal?: AbortSignal;
}

/**
 * Scan one URL. Pass noCache for an explicit re-scan, so a user who has just
 * fixed something is not handed the five minute old cached report.
 */
export function scanUrl(url: string, options: ScanOptions = {}): Promise<SeoReport> {
  return post<SeoReport>(
    '/api/scan',
    { url, noCache: options.noCache === true },
    { signal: options.signal }
  );
}

/** The largest document /api/analyze accepts, kept in step with the server. */
export const MAX_PASTED_HTML_BYTES = 2 * 1024 * 1024;

/**
 * Run every check against markup the caller already has. Nothing is fetched, so
 * this works for localhost, staging behind a VPN, pages that need a login, and
 * sites that turn scanners away.
 */
export function analyzeHtml(
  url: string,
  html: string,
  options: { signal?: AbortSignal } = {}
): Promise<SeoReport> {
  return post<SeoReport>(
    '/api/analyze',
    { url, html },
    {
      timeoutMessage: 'Reading that document took too long.',
      signal: options.signal,
    }
  );
}

export function scanBatch(
  urls: string[]
): Promise<{ results: BatchScanItem[]; scanned: number; failed: number }> {
  return post('/api/scan/batch', { urls }, { timeoutMs: BATCH_TIMEOUT_MS });
}

export async function fetchCatalog(): Promise<CheckCatalog> {
  const response = await fetch('/api/checks');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new ApiError('server', 'Could not load the check catalog.');
  }
  return data.data as CheckCatalog;
}

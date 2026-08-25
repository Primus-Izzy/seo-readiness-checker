import type { BatchScanItem, CheckCatalog, SeoReport } from '../types/seo';

const SCAN_TIMEOUT_MS = 60_000;

export class ApiError extends Error {}

const TIMED_OUT = 'The scan timed out. The target site may be slow, so please try again.';

async function post<T>(
  path: string,
  body: unknown,
  timeoutMs = SCAN_TIMEOUT_MS,
  timeoutMessage = TIMED_OUT
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ApiError(timeoutMessage);
    }
    throw new ApiError('Could not reach the scanner. Check your connection and try again.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new ApiError(data?.error || `Request failed with status ${response.status}`);
  }
  return data.data as T;
}

/**
 * Scan one URL. Pass noCache for an explicit re-scan, so a user who has just
 * fixed something is not handed the five minute old cached report.
 */
export function scanUrl(url: string, noCache = false): Promise<SeoReport> {
  return post<SeoReport>('/api/scan', { url, noCache });
}

/** The largest document /api/analyze accepts, kept in step with the server. */
export const MAX_PASTED_HTML_BYTES = 2 * 1024 * 1024;

/**
 * Run every check against markup the caller already has. Nothing is fetched, so
 * this works for localhost, staging behind a VPN, pages that need a login, and
 * sites that turn scanners away.
 */
export function analyzeHtml(url: string, html: string): Promise<SeoReport> {
  return post<SeoReport>(
    '/api/analyze',
    { url, html },
    SCAN_TIMEOUT_MS,
    'Analysing that page took too long. Try a smaller document.'
  );
}

export function scanBatch(urls: string[]): Promise<{ results: BatchScanItem[]; scanned: number; failed: number }> {
  return post('/api/scan/batch', { urls }, 180_000);
}

export async function fetchCatalog(): Promise<CheckCatalog> {
  const response = await fetch('/api/checks');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new ApiError('Could not load the check catalog');
  }
  return data.data as CheckCatalog;
}

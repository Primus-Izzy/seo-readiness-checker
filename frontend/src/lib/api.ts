import type { BatchScanItem, CheckCatalog, SeoReport } from '../types/seo';

const SCAN_TIMEOUT_MS = 60_000;

class ApiError extends Error {}

async function post<T>(path: string, body: unknown, timeoutMs = SCAN_TIMEOUT_MS): Promise<T> {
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
      throw new ApiError('The scan timed out. The target site may be slow, so please try again.');
    }
    throw new ApiError('Could not reach the scanner. Check your connection and try again.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new ApiError(data?.error || `Request failed with status ${response.status}`);
  }
  return data.data as T;
}

export function scanUrl(url: string, noCache = false): Promise<SeoReport> {
  return post<SeoReport>('/api/scan', { url, noCache });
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

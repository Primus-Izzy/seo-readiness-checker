import type { SeoReport } from '../types/seo';

const STORAGE_KEY = 'seo-checker.history.v1';
const MAX_ENTRIES = 40;

export interface HistoryEntry {
  url: string;
  finalUrl: string;
  score: number;
  scannedAt: string;
  failed: number;
  warnings: number;
}

function read(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function write(entries: HistoryEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // Storage can be full or blocked. History is a convenience, so fail quietly.
  }
}

export function loadHistory(): HistoryEntry[] {
  return read();
}

/**
 * Identity of a scanned page: origin plus path, ignoring the trailing slash.
 * Two different pages on one host must not be treated as the same page, which
 * is what made the "since last scan" badge compare unrelated URLs.
 */
export function pageKey(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.protocol}//${parsed.host.replace(/^www\./i, '').toLowerCase()}${path}`;
  } catch {
    return url;
  }
}

export function recordScan(report: SeoReport): HistoryEntry[] {
  const entry: HistoryEntry = {
    url: report.url,
    finalUrl: report.finalUrl,
    score: report.score,
    scannedAt: report.scannedAt,
    failed: report.summary.failed,
    warnings: report.summary.warnings,
  };
  // Keep one row per page so re-opening a bookmarked report does not fill the
  // list with copies of itself.
  const key = pageKey(report.finalUrl);
  const next = [entry, ...read().filter((e) => pageKey(e.finalUrl) !== key)];
  write(next);
  return next.slice(0, MAX_ENTRIES);
}

export function clearHistory(): HistoryEntry[] {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return [];
}

/**
 * Score of the previous scan of the SAME page, so the UI can show real movement.
 * Returns null when this page has not been scanned before.
 */
export function previousScoreFor(finalUrl: string, entries: HistoryEntry[]): number | null {
  const key = pageKey(finalUrl);
  const match = entries.slice(1).find((e) => pageKey(e.finalUrl) === key);
  return match ? match.score : null;
}

export function safeHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

/** Display label for a history row: host plus path when the path is not the root. */
export function shortLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${safeHost(url)}${path}`;
  } catch {
    return url;
  }
}

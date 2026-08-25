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

export function recordScan(report: SeoReport): HistoryEntry[] {
  const entry: HistoryEntry = {
    url: report.url,
    finalUrl: report.finalUrl,
    score: report.score,
    scannedAt: report.scannedAt,
    failed: report.summary.failed,
    warnings: report.summary.warnings,
  };
  const next = [entry, ...read()];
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
 * The score of the previous scan of the same site, so the UI can show movement
 * since last time.
 */
export function previousScoreFor(finalUrl: string, entries: HistoryEntry[]): number | null {
  const host = safeHost(finalUrl);
  const match = entries.slice(1).find((e) => safeHost(e.finalUrl) === host);
  return match ? match.score : null;
}

export function safeHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

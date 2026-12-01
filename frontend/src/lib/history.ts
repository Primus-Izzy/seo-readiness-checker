import type { SeoReport } from '../types/seo';

const STORAGE_KEY = 'seo-checker.history.v1';
const DONE_KEY = 'seo-checker.done.v1';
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
    // The ticked-off fixes are keyed by page, so leaving them behind would keep
    // a record of which addresses were scanned after the list said it was clear.
    localStorage.removeItem(DONE_KEY);
  } catch {
    // ignore
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* Fixes marked done                                                   */
/* ------------------------------------------------------------------ */

/**
 * Which recommendations the reader has already ticked off, per page. Working
 * through six fixes takes longer than one sitting, so the ticks survive a
 * reload the same way the history list does.
 */
interface DonePage {
  page: string;
  ids: string[];
}

function readDone(): DonePage[] {
  try {
    const raw = localStorage.getItem(DONE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is DonePage =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as DonePage).page === 'string' &&
        Array.isArray((entry as DonePage).ids) &&
        (entry as DonePage).ids.every((id) => typeof id === 'string')
    );
  } catch {
    return [];
  }
}

function writeDone(pages: DonePage[]): void {
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify(pages.slice(0, MAX_ENTRIES)));
  } catch {
    // Storage can be full or blocked. The ticks are a convenience, so fail quietly.
  }
}

/** The check ids already marked done for this page. */
export function loadDoneFixes(finalUrl: string): string[] {
  const key = pageKey(finalUrl);
  return readDone().find((entry) => entry.page === key)?.ids ?? [];
}

/** Tick or untick one fix. Returns the page's full list afterwards. */
export function setDoneFix(finalUrl: string, checkId: string, done: boolean): string[] {
  const key = pageKey(finalUrl);
  const pages = readDone();
  const current = pages.find((entry) => entry.page === key)?.ids ?? [];
  const ids = done
    ? current.includes(checkId)
      ? current
      : [...current, checkId]
    : current.filter((id) => id !== checkId);

  // Most recent page first, and a page with nothing ticked stops taking a slot.
  const next = [{ page: key, ids }, ...pages.filter((entry) => entry.page !== key)].filter(
    (entry) => entry.ids.length > 0
  );
  writeDone(next);
  return ids;
}

/**
 * Score of the previous scan of the SAME page, so the UI can show real movement.
 * Returns null when this page has not been scanned before.
 *
 * Pass the history as it was before the new scan is recorded: recordScan keeps
 * one row per page, so afterwards the earlier score is gone.
 */
export function previousScoreFor(finalUrl: string, entries: HistoryEntry[]): number | null {
  const key = pageKey(finalUrl);
  const match = entries.find((e) => pageKey(e.finalUrl) === key);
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

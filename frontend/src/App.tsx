import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BatchScanItem, SeoReport } from './types/seo';
import { analyzeHtml, ApiError, isCancelled, scanUrl, type ApiErrorKind } from './lib/api';
import {
  clearHistory,
  loadHistory,
  previousScoreFor,
  recordScan,
  safeHost,
  type HistoryEntry,
} from './lib/history';
import Header, { type ViewId } from './components/Header';
import ScanForm from './components/ScanForm';
import PasteScan, { type PasteState } from './components/PasteScan';
import ReportView from './components/ReportView';
import BatchPanel, { type BatchState } from './components/BatchPanel';
import ChecksLibrary from './components/ChecksLibrary';
import ApiDocs from './components/ApiDocs';
import HistoryPanel from './components/HistoryPanel';
import ErrorBoundary from './components/ErrorBoundary';
import Logo from './components/Logo';
import { Skeleton } from './components/ui';

type Theme = 'light' | 'dark';

const VALID_VIEWS: ViewId[] = ['scan', 'paste', 'batch', 'guide', 'api'];

/** Which input produced a report, so each tab keeps its own result. */
type ReportSource = 'scan' | 'paste';

function initialTheme(): Theme {
  try {
    const stored = localStorage.getItem('seo-checker.theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // localStorage can be blocked; fall through to the system preference.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function requestedView(): ViewId | null {
  const requested = new URLSearchParams(window.location.search).get('view');
  return VALID_VIEWS.includes(requested as ViewId) ? (requested as ViewId) : null;
}

/** Rewrite one query parameter without discarding the others. */
function setQueryParam(key: string, value: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(key);
  else params.set(key, value);
  const query = params.toString();
  window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
}

const EMPTY_BATCH: BatchState = { input: '', items: null, loading: false, error: null };
const EMPTY_PASTE: PasteState = { url: '', html: '', fileError: null };

/* ------------------------------------------------------------------ *
 * The wait
 * ------------------------------------------------------------------ */

interface Stage {
  /** Seconds elapsed at which this stage becomes the current one. */
  at: number;
  label: string;
}

// A scan takes three to thirty seconds, so the wait gets named steps rather
// than one anonymous spinner. The timings are the shape of a typical scan, and
// the last stage holds until the answer arrives.
const SCAN_STAGES: Stage[] = [
  { at: 0, label: 'Fetching the page' },
  { at: 3, label: 'Reading robots.txt and the sitemap' },
  { at: 8, label: 'Running 59 checks' },
  { at: 16, label: 'Building your report' },
];

const PASTE_STAGES: Stage[] = [
  { at: 0, label: 'Reading the HTML you pasted' },
  { at: 2, label: 'Running 59 checks' },
  { at: 6, label: 'Building your report' },
];

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'a minute' : `${minutes} minutes`;
}

/** Ticks once a second from mount, which is how long the caller has waited. */
function useElapsedSeconds(): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000
    );
    return () => window.clearInterval(id);
  }, []);
  return seconds;
}

interface ScanProgressProps {
  mode: ReportSource;
  onCancel: () => void;
  /** One line instead of the full list, for the strip above a stale report. */
  compact?: boolean;
}

function ScanProgress({ mode, onCancel, compact = false }: ScanProgressProps) {
  const stages = mode === 'paste' ? PASTE_STAGES : SCAN_STAGES;
  const seconds = useElapsedSeconds();
  const current = stages.reduce((found, stage, index) => (seconds >= stage.at ? index : found), 0);

  return (
    <div className="no-print flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        {/* The only live region while a scan runs, so stages are announced. */}
        <p className="text-base font-semibold text-ink" role="status" aria-live="polite">
          {stages[current].label}
        </p>

        {!compact && (
          <ol className="mt-4 space-y-3">
            {stages.map((stage, index) => (
              <li
                key={stage.label}
                className={`flex items-center gap-3 text-caption ${index === current ? 'text-ink' : 'text-ink3'}`}
              >
                <span aria-hidden="true" className="w-3 shrink-0 text-center">
                  {index < current ? '✓' : index === current ? '•' : ''}
                </span>
                {stage.label}
                {index < current && <span className="sr-only">done</span>}
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="flex items-center gap-4">
        {/* Silent until the wait is long enough to be worth counting. */}
        {seconds >= 5 && (
          <span className="text-caption tabular-nums text-ink3">{formatElapsed(seconds)}</span>
        )}
        <button type="button" className="btn-muted btn-sm tap" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The report's own shape, so the page does not jump when the answer lands. */
function ReportSkeleton() {
  return (
    <div className="no-print mt-8 space-y-8" aria-hidden="true">
      <div className="card-raised p-6">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-4">
            <Skeleton className="h-3 w-1/4" />
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
          <div className="shrink-0" style={{ width: 148, height: 148 }}>
            <Skeleton className="h-full w-full rounded-full" />
          </div>
        </div>
      </div>

      <div className="card-raised p-6">
        <Skeleton className="h-4 w-1/3" />
        <div className="mt-6 space-y-6">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-start gap-4">
              <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card-raised p-6">
        <Skeleton className="h-4 w-1/4" />
        <div className="mt-6 space-y-4">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="flex items-center gap-4">
              <Skeleton className="h-6 w-6 shrink-0 rounded-full" />
              <Skeleton className="h-3 flex-1" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * A re-scan freezes the old report rather than dimming the page. inert takes
 * the keyboard with it, which pointer-events-none never did.
 */
function FrozenWhileBusy({ busy, children }: { busy: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.toggleAttribute('inert', busy);
  }, [busy]);
  return (
    <div ref={ref} aria-busy={busy} className="scroll-mt-16">
      {children}
    </div>
  );
}

function StaleReportBanner({
  mode,
  host,
  onCancel,
}: {
  mode: ReportSource;
  host: string;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Freezing the report can strand focus on the button that started the
  // re-scan, so pick it up here, but only when it was actually lost.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) ref.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="no-print mt-8 rounded-2xl border border-line bg-sunken p-6"
    >
      <p className="eyebrow">Showing the previous report</p>
      <p className="mt-2 max-w-prose text-base text-ink2">
        Running a fresh scan of {host}. The report below stays readable until the new one lands.
      </p>
      <div className="mt-4">
        <ScanProgress mode={mode} onCancel={onCancel} compact />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Failure
 * ------------------------------------------------------------------ */

type FailureAction = 'retry' | 'paste' | 'edit' | 'wait';

interface Failure {
  kind: ApiErrorKind;
  /** The address that was attempted, carried into Paste mode. */
  url: string;
  host: string;
  retryAfterSeconds: number | null;
}

interface FailureCopy {
  title: string;
  cause: string;
  action: FailureAction;
  actionLabel: string;
}

/**
 * Every class of failure gets its own card: a title, a plain cause, and one
 * press. Anything the server says that is not a class we recognise arrives here
 * as 'server', so a raw error string never reaches the page.
 */
function failureCopy(failure: Failure): FailureCopy {
  const where = failure.host || 'that address';

  switch (failure.kind) {
    case 'unresolvable':
      return {
        title: 'That address did not resolve',
        cause: `Nothing on the public internet answers for ${where}. Check the spelling, or the domain may be new and still propagating.`,
        action: 'retry',
        actionLabel: 'Try again',
      };
    case 'refused':
      return {
        title: 'The scanner will not fetch that address',
        cause: `Fetching is limited to public hosts on the standard web ports, so ${where} is refused. Paste the page source instead and all 59 checks still run.`,
        action: 'paste',
        actionLabel: 'Use Paste mode',
      };
    case 'timeout':
      return {
        title: 'The site took too long',
        cause: `${where} did not send a page within sixty seconds. A slow site often answers on a second attempt.`,
        action: 'retry',
        actionLabel: 'Try again',
      };
    case 'rate-limit':
      // The server sends Retry-After, so the wait can be counted out. Without
      // it there is no honest number to show and the button stays live.
      return failure.retryAfterSeconds
        ? {
            title: 'You have reached the scan limit',
            cause: `This connection has run too many scans. The limit lifts in ${formatWait(failure.retryAfterSeconds)}.`,
            action: 'wait',
            actionLabel: 'Try again',
          }
        : {
            title: 'You have reached the scan limit',
            cause: 'This connection has run too many scans. Wait a few minutes, then run it again.',
            action: 'retry',
            actionLabel: 'Try again',
          };
    case 'busy':
      // The server says when a slot is likely to be free, so the wait is
      // counted out the same way a rate limit is.
      return failure.retryAfterSeconds
        ? {
            title: 'The scanner is busy',
            cause: `Every scan slot is taken right now. Try again in ${formatWait(failure.retryAfterSeconds)}.`,
            action: 'wait',
            actionLabel: 'Try again',
          }
        : {
            title: 'The scanner is busy',
            cause: 'Every scan slot is taken right now. Try again in a few seconds.',
            action: 'retry',
            actionLabel: 'Try again',
          };
    case 'offline':
      return {
        title: 'Could not reach the scanner',
        cause:
          'The request never left this browser, or the server did not answer. Check your connection, then run it again.',
        action: 'retry',
        actionLabel: 'Try again',
      };
    case 'upstream':
      return {
        title: 'The site did not return a readable page',
        cause: `${where} answered, but not with HTML the scanner could read. Pages behind a login or a bot filter do this. Paste the source and every check still runs.`,
        action: 'paste',
        actionLabel: 'Use Paste mode',
      };
    case 'invalid-url':
      return {
        title: 'That is not a web address',
        cause: 'Enter a full address, such as example.com or https://example.com/pricing.',
        action: 'edit',
        actionLabel: 'Edit the address',
      };
    case 'too-large':
      return {
        title: 'That document is too large',
        cause:
          'The scanner reads up to 2 MB of HTML. Save the page source and strip any inlined images or data before pasting it.',
        action: 'edit',
        actionLabel: 'Edit the HTML',
      };
    default:
      return {
        title: 'The scan did not finish',
        cause:
          'The scanner stopped partway through and nothing was saved. This is usually temporary.',
        action: 'retry',
        actionLabel: 'Try again',
      };
  }
}

/** Counts down to the moment the rate limit lifts, then becomes the door. */
function RetryCountdown({
  seconds,
  label,
  onRetry,
}: {
  seconds: number;
  label: string;
  onRetry: () => void;
}) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
    if (seconds <= 0) return;
    const id = window.setInterval(() => setLeft((value) => (value <= 1 ? 0 : value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [seconds]);

  if (left <= 0) {
    return (
      <button type="button" className="btn-primary tap" onClick={onRetry}>
        {label}
      </button>
    );
  }
  return (
    <button type="button" className="btn-primary tap" disabled aria-disabled="true">
      {label} in {formatElapsed(left)}
    </button>
  );
}

interface FailureCardProps {
  failure: Failure;
  onRetry: () => void;
  onPaste: () => void;
  onEdit: () => void;
}

function FailureCard({ failure, onRetry, onPaste, onEdit }: FailureCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const copy = failureCopy(failure);

  // A failure is the whole answer to what the user just pressed, so focus goes
  // to it rather than being left on a button that now does nothing.
  useEffect(() => {
    ref.current?.focus();
  }, [failure]);

  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="card-raised mt-8 p-6"
      style={{ borderColor: 'var(--fail-border)', backgroundColor: 'var(--fail-bg)' }}
    >
      <h2 className="text-section text-ink">{copy.title}</h2>
      <p className="mt-3 max-w-prose text-base text-ink2">{copy.cause}</p>
      <div className="mt-6">
        {copy.action === 'wait' ? (
          <RetryCountdown
            seconds={failure.retryAfterSeconds ?? 0}
            label={copy.actionLabel}
            onRetry={onRetry}
          />
        ) : (
          <button
            type="button"
            className="btn-primary tap"
            onClick={copy.action === 'paste' ? onPaste : copy.action === 'edit' ? onEdit : onRetry}
          >
            {copy.actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}

/** Anything thrown by a scan, reduced to one of the classes we can render. */
function toFailure(error: unknown, url: string): Failure {
  if (error instanceof ApiError) {
    return {
      kind: error.kind,
      url,
      host: error.host || safeHost(url),
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  return { kind: 'server', url, host: safeHost(url), retryAfterSeconds: null };
}

/* ------------------------------------------------------------------ *
 * App
 * ------------------------------------------------------------------ */

export default function App() {
  const [view, setView] = useState<ViewId>(() => requestedView() ?? 'scan');
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [status, setStatus] = useState('');
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  // Scan and Paste keep separate slots, so a scan that lands late can never
  // appear under the Paste tab, and neither can overwrite the other.
  const [scanReport, setScanReport] = useState<SeoReport | null>(null);
  const [scanFailure, setScanFailure] = useState<Failure | null>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scannedUrl, setScannedUrl] = useState('');
  const [previousScore, setPreviousScore] = useState<number | null>(null);

  const [pasteReport, setPasteReport] = useState<SeoReport | null>(null);
  const [pasteFailure, setPasteFailure] = useState<Failure | null>(null);
  const [pasteLoading, setPasteLoading] = useState(false);

  // Batch state lives here so switching tabs mid run does not discard results.
  const [batch, setBatch] = useState<BatchState>(EMPTY_BATCH);
  // Same for the pasted document, which is the most expensive thing to retype.
  const [paste, setPaste] = useState<PasteState>(EMPTY_PASTE);

  const autoScanned = useRef(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const landedOn = useRef<SeoReport | null>(null);

  // Every request carries an id, and only the newest one is allowed to write.
  const scanRequest = useRef(0);
  const pasteRequest = useRef(0);
  const scanAbort = useRef<AbortController | null>(null);
  const pasteAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('seo-checker.theme', theme);
    } catch {
      // Persisting the choice is optional.
    }
  }, [theme]);

  useEffect(() => {
    setHistory(loadHistory());
  }, []);

  const runScan = useCallback(async (url: string, opts: { noCache?: boolean } = {}) => {
    scanAbort.current?.abort();
    const controller = new AbortController();
    scanAbort.current = controller;
    const id = ++scanRequest.current;

    setView('scan');
    setQueryParam('view', null);
    setScanLoading(true);
    setScanFailure(null);
    // This region announces the start and the outcome. The stages in between
    // are announced by ScanProgress, which owns them.
    setStatus(`Scanning ${safeHost(url)}.`);
    setScannedUrl(url);

    try {
      const result = await scanUrl(url, {
        noCache: opts.noCache === true,
        signal: controller.signal,
      });
      if (id !== scanRequest.current) return;
      setScanReport(result);
      setScannedUrl(result.finalUrl);
      // Read the earlier score first: recording keeps one row per page and
      // replaces it.
      const previous = previousScoreFor(result.finalUrl, loadHistory());
      const updated = recordScan(result);
      setPreviousScore(previous);
      setHistory(updated);
      setStatus(
        `Scan complete. ${safeHost(result.finalUrl)} scored ${result.score} out of 100, ` +
          `${result.summary.failed} issues and ${result.summary.warnings} warnings found.`
      );
      setQueryParam('url', result.finalUrl);
    } catch (err) {
      if (id !== scanRequest.current) return;
      if (isCancelled(err)) {
        setStatus('Scan cancelled.');
        return;
      }
      const failure = toFailure(err, url);
      setScanFailure(failure);
      setStatus(`Scan failed. ${failureCopy(failure).title}.`);
    } finally {
      if (id === scanRequest.current) setScanLoading(false);
    }
  }, []);

  /**
   * Same result path as runScan, against markup the user already has. The
   * report is not written to history: history entries are re-opened by scanning
   * them again, and a pasted page has nothing to fetch.
   */
  const runAnalyze = useCallback(async (url: string, html: string) => {
    pasteAbort.current?.abort();
    const controller = new AbortController();
    pasteAbort.current = controller;
    const id = ++pasteRequest.current;

    setView('paste');
    setQueryParam('view', 'paste');
    setQueryParam('url', null);
    setPasteLoading(true);
    setPasteFailure(null);
    setStatus(`Running checks on the HTML you pasted for ${safeHost(url)}.`);

    try {
      const result = await analyzeHtml(url, html, { signal: controller.signal });
      if (id !== pasteRequest.current) return;
      setPasteReport(result);
      setStatus(
        `Analysis complete. ${safeHost(result.finalUrl)} scored ${result.score} out of 100, ` +
          `${result.summary.failed} issues and ${result.summary.warnings} warnings found.`
      );
    } catch (err) {
      if (id !== pasteRequest.current) return;
      if (isCancelled(err)) {
        setStatus('Analysis cancelled.');
        return;
      }
      const failure = toFailure(err, url);
      setPasteFailure(failure);
      setStatus(`Analysis failed. ${failureCopy(failure).title}.`);
    } finally {
      if (id === pasteRequest.current) setPasteLoading(false);
    }
  }, []);

  // Land on the report's own heading. Focusing the wrapper painted a 2px ring
  // around six thousand pixels of document and told a screen reader nothing.
  // Each report is landed on once, so changing tabs never steals focus.
  useEffect(() => {
    const shown = view === 'scan' ? scanReport : view === 'paste' ? pasteReport : null;
    const busy = view === 'paste' ? pasteLoading : scanLoading;
    if (!shown || busy || landedOn.current === shown) return;
    landedOn.current = shown;

    const heading = reportRef.current?.querySelector<HTMLElement>('#report-title');
    if (heading) {
      // ReportView owns that attribute; set it only if it is missing.
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus();
    } else {
      mainRef.current?.focus();
    }
  }, [view, scanReport, pasteReport, scanLoading, pasteLoading]);

  // Scanning ?url=... on load makes every report a shareable link. A ?view=
  // in the same link wins, so a bookmarked tab is not yanked away.
  useEffect(() => {
    if (autoScanned.current) return;
    autoScanned.current = true;
    const params = new URLSearchParams(window.location.search);
    const target = params.get('url');
    if (target && !requestedView()) void runScan(target);
    else if (target) setScannedUrl(target);
  }, [runScan]);

  const changeView = useCallback((next: ViewId) => {
    setView(next);
    setQueryParam('view', next === 'scan' ? null : next);
  }, []);

  const openReport = useCallback(
    (url: string) => {
      void runScan(url);
    },
    [runScan]
  );

  const cancelScan = () => {
    scanAbort.current?.abort();
  };

  const cancelPaste = () => {
    pasteAbort.current?.abort();
  };

  const startNewScan = () => {
    scanAbort.current?.abort();
    setScanReport(null);
    setScanFailure(null);
    setStatus('');
    setScannedUrl('');
    setPreviousScore(null);
    setQueryParam('url', null);
  };

  const startNewPaste = () => {
    pasteAbort.current?.abort();
    setPasteReport(null);
    setPasteFailure(null);
    setStatus('');
    setPaste(EMPTY_PASTE);
  };

  /** Carry a refused address into Paste mode, which is the way through it. */
  const switchToPaste = (url: string) => {
    setScanFailure(null);
    setPaste((current) => ({ ...current, url, fileError: null }));
    setView('paste');
    setQueryParam('view', 'paste');
    window.requestAnimationFrame(() => {
      document.getElementById('paste-html')?.focus();
    });
  };

  const focusField = (id: string) => {
    const field = document.getElementById(id);
    if (field instanceof HTMLElement) field.focus();
  };

  // Re-scan re-fetches for a scanned page and re-reads the textarea for a
  // pasted one, so the button means "run it again" in both modes.
  const rescanPaste = (url: string) => {
    void runAnalyze(url, paste.html);
  };

  const scanFailureCard = scanFailure && (
    <FailureCard
      failure={scanFailure}
      onRetry={() => void runScan(scanFailure.url, { noCache: true })}
      onPaste={() => switchToPaste(scanFailure.url)}
      onEdit={() => {
        setScanFailure(null);
        focusField('url');
      }}
    />
  );

  const scanSlot = (
    <>
      {scanLoading && !scanReport && (
        <>
          <div className="card-raised mt-8 p-6">
            <ScanProgress mode="scan" onCancel={cancelScan} />
          </div>
          <ReportSkeleton />
        </>
      )}

      {scanLoading && scanReport && (
        <StaleReportBanner mode="scan" host={safeHost(scannedUrl)} onCancel={cancelScan} />
      )}

      {/* With no report yet the failure is the answer, so it takes the slot.
          With one on screen it sits under the report it failed to replace. */}
      {!scanReport && scanFailureCard}

      {scanReport && (
        <FrozenWhileBusy busy={scanLoading}>
          <div ref={reportRef}>
            <ErrorBoundary label="The report">
              <ReportView report={scanReport} previousScore={previousScore} onRescan={runScan} />
            </ErrorBoundary>
          </div>
        </FrozenWhileBusy>
      )}

      {scanReport && scanFailureCard}
    </>
  );

  const pasteFailureCard = pasteFailure && (
    <FailureCard
      failure={pasteFailure}
      onRetry={() => void runAnalyze(pasteFailure.url, paste.html)}
      onPaste={() => focusField('paste-html')}
      onEdit={() => {
        setPasteFailure(null);
        focusField(pasteFailure.kind === 'invalid-url' ? 'paste-url' : 'paste-html');
      }}
    />
  );

  const pasteSlot = (
    <>
      {pasteLoading && !pasteReport && (
        <>
          <div className="card-raised mt-8 p-6">
            <ScanProgress mode="paste" onCancel={cancelPaste} />
          </div>
          <ReportSkeleton />
        </>
      )}

      {pasteLoading && pasteReport && (
        <StaleReportBanner mode="paste" host={safeHost(paste.url)} onCancel={cancelPaste} />
      )}

      {!pasteReport && pasteFailureCard}

      {pasteReport && (
        <FrozenWhileBusy busy={pasteLoading}>
          <div ref={reportRef}>
            <ErrorBoundary label="The report">
              <ReportView report={pasteReport} previousScore={null} onRescan={rescanPaste} />
            </ErrorBoundary>
          </div>
        </FrozenWhileBusy>
      )}

      {pasteReport && pasteFailureCard}
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link btn-primary no-print">
        Skip to content
      </a>

      <Header
        view={view}
        onChangeView={changeView}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />

      <main
        ref={mainRef}
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-content flex-1 px-4 sm:px-8"
      >
        {/* One live region for outcomes. Progress is announced by ScanProgress. */}
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {status}
        </p>

        {view === 'scan' && (
          <>
            <ScanForm
              onScan={(url) => void runScan(url)}
              loading={scanLoading}
              value={scannedUrl}
              onValueChange={setScannedUrl}
              compact={!!scanReport}
            />

            {scanReport && (
              <div className="no-print pb-6 pt-4">
                <button
                  type="button"
                  className="tap text-sm font-semibold text-ink3 hover:text-primary"
                  onClick={startNewScan}
                >
                  ← Start a new scan
                </button>
              </div>
            )}

            {scanSlot}

            {!scanReport && !scanLoading && (
              <div className="pb-16 pt-12">
                <HistoryPanel
                  entries={history}
                  onSelect={openReport}
                  onClear={() => setHistory(clearHistory())}
                />
              </div>
            )}
          </>
        )}

        {view === 'paste' && (
          <>
            <PasteScan
              state={paste}
              onChange={setPaste}
              onAnalyze={(url, html) => void runAnalyze(url, html)}
              loading={pasteLoading}
              compact={!!pasteReport}
            />

            {pasteReport && (
              <div className="no-print pb-6 pt-4">
                <button
                  type="button"
                  className="tap text-sm font-semibold text-ink3 hover:text-primary"
                  onClick={startNewPaste}
                >
                  ← Start over
                </button>
              </div>
            )}

            {pasteSlot}
          </>
        )}

        {/* Kept mounted so a running batch survives a trip to another tab. */}
        <div hidden={view !== 'batch'}>
          <ErrorBoundary label="Batch results">
            <BatchPanel
              state={batch}
              onChange={setBatch}
              onOpenReport={openReport}
              active={view === 'batch'}
            />
          </ErrorBoundary>
        </div>

        {view === 'guide' && <ChecksLibrary />}
        {view === 'api' && <ApiDocs />}
      </main>

      <footer className="no-print border-t border-line bg-surface">
        <div className="mx-auto flex max-w-content flex-col items-center justify-between gap-4 px-4 py-6 text-sm text-ink3 sm:flex-row sm:px-8">
          <Logo size={28} />
          <p>Technical, content, and AI search readiness in one report.</p>
        </div>
      </footer>
    </div>
  );
}

export type { BatchScanItem };

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BatchScanItem, SeoReport } from './types/seo';
import { analyzeHtml, scanUrl } from './lib/api';
import { clearHistory, loadHistory, previousScoreFor, recordScan, safeHost, type HistoryEntry } from './lib/history';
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
import { Spinner } from './components/ui';

type Theme = 'light' | 'dark';

const VALID_VIEWS: ViewId[] = ['scan', 'paste', 'batch', 'guide', 'api'];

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

/** Which input produced the report on screen, so each tab shows its own result. */
type ReportSource = 'scan' | 'paste';

export default function App() {
  const [view, setView] = useState<ViewId>(() => requestedView() ?? 'scan');
  const [report, setReport] = useState<SeoReport | null>(null);
  const [scannedUrl, setScannedUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [previousScore, setPreviousScore] = useState<number | null>(null);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [reportSource, setReportSource] = useState<ReportSource>('scan');
  // Batch state lives here so switching tabs mid run does not discard results.
  const [batch, setBatch] = useState<BatchState>(EMPTY_BATCH);
  // Same for the pasted document, which is the most expensive thing to retype.
  const [paste, setPaste] = useState<PasteState>(EMPTY_PASTE);
  const autoScanned = useRef(false);
  const reportRef = useRef<HTMLDivElement>(null);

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
    setView('scan');
    setReportSource('scan');
    setQueryParam('view', null);
    setLoading(true);
    setError(null);
    setStatus(`Scanning ${safeHost(url)}`);
    setScannedUrl(url);
    // The previous report stays mounted and dimmed so a re-scan does not throw
    // the reader back to an empty page.

    try {
      const result = await scanUrl(url, opts.noCache === true);
      setReport(result);
      setScannedUrl(result.finalUrl);
      const updated = recordScan(result);
      setPreviousScore(previousScoreFor(result.finalUrl, updated));
      setHistory(updated);
      setStatus(
        `Scan complete. ${safeHost(result.finalUrl)} scored ${result.score} out of 100, ` +
          `${result.summary.failed} issues and ${result.summary.warnings} warnings found.`
      );
      setQueryParam('url', result.finalUrl);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong';
      setError(message);
      setStatus(`Scan failed. ${message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Same result path as runScan, against markup the user already has. The report
   * is not written to history: history entries are re-opened by scanning them
   * again, and a pasted page has nothing to fetch.
   */
  const runAnalyze = useCallback(async (url: string, html: string) => {
    setView('paste');
    setReportSource('paste');
    setQueryParam('view', 'paste');
    setQueryParam('url', null);
    setLoading(true);
    setError(null);
    setPreviousScore(null);
    setStatus(`Running checks on the HTML you pasted for ${safeHost(url)}`);

    try {
      const result = await analyzeHtml(url, html);
      setReport(result);
      setStatus(
        `Analysis complete. ${safeHost(result.finalUrl)} scored ${result.score} out of 100, ` +
          `${result.summary.failed} issues and ${result.summary.warnings} warnings found.`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong';
      setError(message);
      setStatus(`Analysis failed. ${message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  // Move focus to the report when one first appears, so keyboard users are not
  // left at the top of the page after the button they pressed was disabled.
  useEffect(() => {
    if (report && !loading) reportRef.current?.focus();
  }, [report, loading]);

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

  const startNewScan = () => {
    setReport(null);
    setError(null);
    setStatus('');
    setScannedUrl('');
    setPreviousScore(null);
    setQueryParam('url', null);
  };

  const startNewPaste = () => {
    setReport(null);
    setError(null);
    setStatus('');
    setPreviousScore(null);
    setPaste(EMPTY_PASTE);
  };

  // Each tab shows the result it produced, so a pasted report does not turn up
  // under a Scan tab whose URL field says something else.
  const scanBusy = loading && reportSource === 'scan';
  const pasteBusy = loading && reportSource === 'paste';
  const scanResult = reportSource === 'scan' ? report : null;
  const pasteResult = reportSource === 'paste' ? report : null;

  // Re-scan re-fetches for a scanned page and re-reads the textarea for a pasted
  // one, so the button means "run it again" in both modes.
  const rescan =
    reportSource === 'paste'
      ? (url: string) => {
          void runAnalyze(url, paste.html);
        }
      : runScan;

  const resultBlock = (
    <>
      {error && (
        <div role="alert" className="card mt-6 border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] p-5">
          <p className="font-semibold text-danger">{reportSource === 'paste' ? 'Analysis failed' : 'Scan failed'}</p>
          <p className="mt-1 text-sm text-ink2">{error}</p>
        </div>
      )}

      {loading && !report && (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink2">
          <Spinner className="h-8 w-8 text-primary" />
          <p className="font-medium">
            {reportSource === 'paste'
              ? 'Running every check on the HTML you pasted'
              : 'Fetching the page and running every check'}
          </p>
          <p className="text-sm text-ink3">This usually takes a few seconds.</p>
        </div>
      )}

      {report && (
        <div
          ref={reportRef}
          tabIndex={-1}
          aria-busy={loading}
          className={loading ? 'pointer-events-none opacity-50 transition-opacity' : 'transition-opacity'}
        >
          <ErrorBoundary label="The report">
            <ReportView report={report} previousScore={previousScore} onRescan={rescan} />
          </ErrorBoundary>
        </div>
      )}
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        view={view}
        onChangeView={changeView}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />

      <main id="main" className="mx-auto w-full max-w-content flex-1 px-4 sm:px-8">
        {/* One live region for the whole scan flow, kept populated on success. */}
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {status}
        </p>

        {view === 'scan' && (
          <>
            <ScanForm
              onScan={(url) => void runScan(url)}
              loading={scanBusy}
              value={scannedUrl}
              onValueChange={setScannedUrl}
              compact={!!scanResult}
            />

            {scanResult && (
              <div className="no-print pb-6 pt-4">
                <button type="button" className="text-sm font-semibold text-ink3 hover:text-primary" onClick={startNewScan}>
                  ← Start a new scan
                </button>
              </div>
            )}

            {reportSource === 'scan' && resultBlock}

            {!scanResult && !scanBusy && (
              <div className="pb-16">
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
              loading={pasteBusy}
              compact={!!pasteResult}
            />

            {pasteResult && (
              <div className="no-print pb-6 pt-4">
                <button type="button" className="text-sm font-semibold text-ink3 hover:text-primary" onClick={startNewPaste}>
                  ← Start over
                </button>
              </div>
            )}

            {reportSource === 'paste' && resultBlock}
          </>
        )}

        {/* Kept mounted so a running batch survives a trip to another tab. */}
        <div hidden={view !== 'batch'}>
          <ErrorBoundary label="Batch results">
            <BatchPanel state={batch} onChange={setBatch} onOpenReport={openReport} active={view === 'batch'} />
          </ErrorBoundary>
        </div>

        {view === 'guide' && <ChecksLibrary />}
        {view === 'api' && <ApiDocs />}
      </main>

      <footer className="no-print border-t border-line bg-surface">
        <div className="mx-auto flex max-w-content flex-col items-center justify-between gap-3 px-4 py-6 text-sm text-ink3 sm:flex-row sm:px-8">
          <Logo size={28} />
          <p>Technical, content, and AI search readiness in one report.</p>
        </div>
      </footer>
    </div>
  );
}

export type { BatchScanItem };

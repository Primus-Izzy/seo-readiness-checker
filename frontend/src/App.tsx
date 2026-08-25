import { useCallback, useEffect, useRef, useState } from 'react';
import type { SeoReport } from './types/seo';
import { scanUrl } from './lib/api';
import { clearHistory, loadHistory, previousScoreFor, recordScan, type HistoryEntry } from './lib/history';
import Header, { type ViewId } from './components/Header';
import ScanForm from './components/ScanForm';
import ReportView from './components/ReportView';
import BatchPanel from './components/BatchPanel';
import ChecksLibrary from './components/ChecksLibrary';
import ApiDocs from './components/ApiDocs';
import HistoryPanel from './components/HistoryPanel';
import Logo from './components/Logo';
import { Spinner } from './components/ui';

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  try {
    const stored = localStorage.getItem('seo-checker.theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // localStorage can be blocked; fall through to the system preference.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const VALID_VIEWS: ViewId[] = ['scan', 'batch', 'guide', 'api'];

function initialView(): ViewId {
  const requested = new URLSearchParams(window.location.search).get('view');
  return VALID_VIEWS.includes(requested as ViewId) ? (requested as ViewId) : 'scan';
}

export default function App() {
  const [view, setView] = useState<ViewId>(initialView);
  const [report, setReport] = useState<SeoReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [previousScore, setPreviousScore] = useState<number | null>(null);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const autoScanned = useRef(false);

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

  const runScan = useCallback(async (url: string) => {
    setView('scan');
    setLoading(true);
    setError(null);
    setReport(null);

    try {
      const result = await scanUrl(url);
      setReport(result);
      const updated = recordScan(result);
      setPreviousScore(previousScoreFor(result.finalUrl, updated));
      setHistory(updated);

      // Keep the address bar in step so the result can be shared or reloaded.
      const shareUrl = `${window.location.pathname}?url=${encodeURIComponent(result.finalUrl)}`;
      window.history.replaceState(null, '', shareUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }, []);

  // Tabs are deep linkable, so the static landing markup can link to them.
  const changeView = useCallback((next: ViewId) => {
    setView(next);
    const params = new URLSearchParams(window.location.search);
    if (next === 'scan') params.delete('view');
    else params.set('view', next);
    const query = params.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  }, []);

  // Scanning ?url=... on load makes every report a shareable link.
  useEffect(() => {
    if (autoScanned.current) return;
    autoScanned.current = true;
    const target = new URLSearchParams(window.location.search).get('url');
    if (target) void runScan(target);
  }, [runScan]);

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        view={view}
        onChangeView={changeView}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />

      <main className="mx-auto w-full max-w-content flex-1 px-4 sm:px-8">
        {view === 'scan' && (
          <>
            <ScanForm onScan={runScan} loading={loading} compact={!!report} />

            {report && (
              <div className="no-print pb-6 pt-4">
                <button type="button" className="text-sm font-semibold text-ink3 hover:text-primary" onClick={() => {
                  setReport(null);
                  setError(null);
                  window.history.replaceState(null, '', window.location.pathname);
                }}>
                  ← Start a new scan
                </button>
              </div>
            )}

            <div aria-live="polite" aria-atomic="true">
              {error && (
                <div
                  role="alert"
                  className="card mt-6 border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] p-5"
                >
                  <p className="font-semibold text-danger">Scan failed</p>
                  <p className="mt-1 text-sm text-ink2">{error}</p>
                </div>
              )}

              {loading && (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink2">
                  <Spinner className="h-8 w-8 text-primary" />
                  <p className="font-medium">Fetching the page and running every check</p>
                  <p className="text-sm text-ink3">This usually takes a few seconds.</p>
                </div>
              )}
            </div>

            {report && !loading && (
              <ReportView report={report} previousScore={previousScore} onRescan={runScan} />
            )}

            {!report && !loading && (
              <div className="pb-16">
                <HistoryPanel
                  entries={history}
                  onSelect={runScan}
                  onClear={() => setHistory(clearHistory())}
                />
              </div>
            )}
          </>
        )}

        {view === 'batch' && <BatchPanel onOpenReport={runScan} />}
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

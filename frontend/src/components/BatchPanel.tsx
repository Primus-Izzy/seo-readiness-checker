import type { BatchScanItem } from '../types/seo';
import { scanBatch } from '../lib/api';
import { exportBatchCsv } from '../lib/export';
import { Spinner } from './ui';
import { scoreColor } from '../lib/score';
import { shortLabel } from '../lib/history';
import { parseUrls } from '../lib/urls';

const MAX_URLS = 10;

export interface BatchState {
  input: string;
  items: BatchScanItem[] | null;
  loading: boolean;
  error: string | null;
}

interface BatchPanelProps {
  state: BatchState;
  onChange: (next: BatchState) => void;
  onOpenReport: (url: string) => void;
  /** Only the visible panel announces its results. */
  active: boolean;
}

export default function BatchPanel({ state, onChange, onOpenReport, active }: BatchPanelProps) {
  const { input, items, loading, error } = state;
  const urls = parseUrls(input);
  const tooMany = urls.length > MAX_URLS;

  const run = async () => {
    onChange({ ...state, loading: true, error: null, items: null });
    try {
      const data = await scanBatch(urls.slice(0, MAX_URLS));
      onChange({ ...state, loading: false, error: null, items: data.results });
    } catch (err) {
      onChange({
        ...state,
        loading: false,
        items: null,
        error: err instanceof Error ? err.message : 'The batch scan failed',
      });
    }
  };

  const scanned = items?.filter((item) => item.ok && item.report) ?? [];
  const averageScore = scanned.length
    ? Math.round(scanned.reduce((sum, item) => sum + (item.report?.score ?? 0), 0) / scanned.length)
    : 0;

  // Checks failing on every scanned page are a template problem; checks failing
  // on one are a content problem. That distinction is what an agency acts on.
  const rollup = (() => {
    const counts = new Map<string, number>();
    for (const item of scanned) {
      for (const rec of item.report?.recommendations.filter((r) => r.status === 'fail') ?? []) {
        counts.set(rec.label, (counts.get(rec.label) ?? 0) + 1);
      }
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    return {
      sitewide: ranked.filter(([, n]) => scanned.length > 1 && n === scanned.length).map(([label]) => label),
      top: ranked[0] ? { label: ranked[0][0], count: ranked[0][1] } : null,
    };
  })();

  return (
    <div className="space-y-6 py-8">
      <section className="card p-6">
        {/*
          This panel stays mounted while other tabs are shown so a running batch
          is not discarded. Its heading is rendered only when the panel is the
          visible view, because two H1 elements in one document is exactly the
          fault this tool reports on other people's pages.
        */}
        {active ? (
          <h1 className="text-2xl font-bold text-ink">Batch scan</h1>
        ) : (
          <p className="text-2xl font-bold text-ink">Batch scan</p>
        )}
        <p className="mt-1 text-ink2">
          Check up to {MAX_URLS} pages in one run. Paste one URL per line, then compare the scores side by side.
        </p>

        <label htmlFor="batch-urls" className="mt-5 block text-sm font-semibold text-ink">
          URLs
        </label>
        <textarea
          id="batch-urls"
          value={input}
          onChange={(event) => onChange({ ...state, input: event.target.value })}
          rows={6}
          spellCheck={false}
          placeholder={'example.com\nexample.com/pricing\nexample.com/blog'}
          className="field mt-2 font-mono text-sm"
          readOnly={loading}
        />

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            onClick={run}
            aria-busy={loading}
            disabled={loading || urls.length === 0}
          >
            {loading ? (
              <>
                <Spinner /> Scanning {Math.min(urls.length, MAX_URLS)} pages
              </>
            ) : (
              `Scan ${urls.length || ''} ${urls.length === 1 ? 'page' : 'pages'}`.replace(/\s+/g, ' ').trim()
            )}
          </button>
          <span className={`text-sm ${tooMany ? 'text-warning' : 'text-ink3'}`}>
            {urls.length} unique URL{urls.length === 1 ? '' : 's'}
            {tooMany && `, only the first ${MAX_URLS} will run`}
          </span>
        </div>

        {loading && (
          <p className="mt-3 text-sm text-ink3">
            Batches run several pages at once and can take a minute. You can switch tabs and come back.
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-brand border border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] px-4 py-3 text-sm font-medium text-danger"
          >
            {error}
          </p>
        )}
      </section>

      {items && (
        <>
          <p className="sr-only" role="status" aria-live="polite">
            {active
              ? `Batch complete. ${scanned.length} of ${items.length} pages scanned, average score ${averageScore}.`
              : ''}
          </p>

          <section className="card p-6" aria-label="Batch insights">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink3">Average score</p>
                <p className="text-3xl font-bold" style={{ color: scoreColor(averageScore) }}>
                  {scanned.length ? averageScore : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink3">Pages scanned</p>
                <p className="text-3xl font-bold text-ink">
                  {scanned.length}
                  <span className="text-base font-medium text-ink3"> / {items.length}</span>
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink3">Most common failure</p>
                <p className="mt-1 font-semibold text-ink">
                  {rollup.top ? `${rollup.top.label} (${rollup.top.count})` : 'No shared failures'}
                </p>
              </div>
            </div>

            {rollup.sitewide.length > 0 && (
              <p className="mt-4 rounded-brand border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-sm text-warning">
                <span className="font-semibold">Failing on every page, so likely a template problem: </span>
                {rollup.sitewide.join(', ')}
              </p>
            )}

            <button type="button" className="btn-muted mt-5" onClick={() => exportBatchCsv(items)}>
              Export results CSV
            </button>
          </section>

          <section className="card overflow-hidden" aria-label="Batch results">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-bg text-xs uppercase tracking-wide text-ink3">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-bold">
                      URL
                    </th>
                    <th scope="col" className="px-4 py-3 font-bold">
                      Score
                    </th>
                    <th scope="col" className="px-4 py-3 font-bold">
                      Top issue
                    </th>
                    <th scope="col" className="px-4 py-3 font-bold">
                      Response
                    </th>
                    <th scope="col" className="px-4 py-3 font-bold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, index) => {
                    const top = item.report?.recommendations[0];
                    const target = item.report?.finalUrl ?? item.url;
                    return (
                      <tr key={`${item.url}-${index}`} className="border-b border-line last:border-0">
                        <td className="max-w-[16rem] truncate px-4 py-3 font-medium text-ink" title={target}>
                          {shortLabel(target)}
                        </td>
                        <td className="px-4 py-3">
                          {item.ok && item.report ? (
                            <span
                              className="rounded-full px-2.5 py-1 text-xs font-bold"
                              style={{
                                color: scoreColor(item.report.score),
                                border: `1px solid ${scoreColor(item.report.score)}`,
                              }}
                            >
                              {item.report.score}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-danger">Failed</span>
                          )}
                        </td>
                        <td className="max-w-[18rem] truncate px-4 py-3 text-ink2">
                          {item.ok ? (top ? top.label : 'No issues found') : item.error}
                        </td>
                        <td className="px-4 py-3 text-ink2">
                          {item.report ? `${item.report.details.loadTimeMs} ms` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          {item.ok && item.report && (
                            <button
                              type="button"
                              className="font-semibold text-accent hover:underline"
                              onClick={() => onOpenReport(target)}
                            >
                              View<span className="sr-only"> the report for {shortLabel(target)}</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

import { useState } from 'react';
import type { BatchScanItem } from '../types/seo';
import { scanBatch } from '../lib/api';
import { exportBatchCsv } from '../lib/export';
import { Spinner, scoreColor } from './ui';
import { safeHost } from '../lib/history';

const MAX_URLS = 10;

interface BatchPanelProps {
  onOpenReport: (url: string) => void;
}

export default function BatchPanel({ onOpenReport }: BatchPanelProps) {
  const [input, setInput] = useState('');
  const [items, setItems] = useState<BatchScanItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const urls = input
    .split(/[\s,]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const tooMany = urls.length > MAX_URLS;

  const run = async () => {
    setLoading(true);
    setError(null);
    setItems(null);
    try {
      const data = await scanBatch(urls.slice(0, MAX_URLS));
      setItems(data.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The batch scan failed');
    } finally {
      setLoading(false);
    }
  };

  const scanned = items?.filter((item) => item.ok && item.report) ?? [];
  const averageScore = scanned.length
    ? Math.round(scanned.reduce((sum, item) => sum + (item.report?.score ?? 0), 0) / scanned.length)
    : 0;

  const commonIssue = (() => {
    const counts = new Map<string, number>();
    for (const item of scanned) {
      for (const rec of item.report?.recommendations.filter((r) => r.status === 'fail') ?? []) {
        counts.set(rec.label, (counts.get(rec.label) ?? 0) + 1);
      }
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return top ? { label: top[0], count: top[1] } : null;
  })();

  return (
    <div className="space-y-6 py-8">
      <section className="card p-6">
        <h1 className="text-2xl font-bold text-ink">Batch scan</h1>
        <p className="mt-1 text-ink2">
          Check up to {MAX_URLS} pages in one run. Paste one URL per line, then compare the scores side by side.
        </p>

        <label htmlFor="batch-urls" className="mt-5 block text-sm font-semibold text-ink">
          URLs
        </label>
        <textarea
          id="batch-urls"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          rows={6}
          spellCheck={false}
          placeholder={'example.com\nexample.com/pricing\nexample.com/blog'}
          className="field mt-2 font-mono text-sm"
          disabled={loading}
        />

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" onClick={run} disabled={loading || urls.length === 0}>
            {loading ? (
              <>
                <Spinner /> Scanning {Math.min(urls.length, MAX_URLS)} pages
              </>
            ) : (
              `Scan ${urls.length || ''} ${urls.length === 1 ? 'page' : 'pages'}`.trim()
            )}
          </button>
          <span className={`text-sm ${tooMany ? 'text-warning' : 'text-ink3'}`}>
            {urls.length} URL{urls.length === 1 ? '' : 's'} entered
            {tooMany && `, only the first ${MAX_URLS} will run`}
          </span>
        </div>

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
          <section className="card p-6" aria-label="Batch insights">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink3">Average score</p>
                <p className="text-3xl font-bold" style={{ color: scoreColor(averageScore) }}>
                  {averageScore}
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
                  {commonIssue ? `${commonIssue.label} (${commonIssue.count})` : 'No shared failures'}
                </p>
              </div>
            </div>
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
                  {items.map((item) => {
                    const top = item.report?.recommendations[0];
                    return (
                      <tr key={item.url} className="border-b border-line last:border-0">
                        <td className="max-w-[16rem] truncate px-4 py-3 font-medium text-ink" title={item.url}>
                          {safeHost(item.report?.finalUrl ?? item.url)}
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
                              onClick={() => onOpenReport(item.report!.finalUrl)}
                            >
                              View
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

import type { BatchScanItem, CheckStatus } from '../types/seo';
import { scanBatch } from '../lib/api';
import { exportBatchCsv } from '../lib/export';
import { Spinner, StackedBar } from './ui';
import { statusRail } from '../lib/status';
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

/**
 * The score bands are the same three the check statuses use, so a row rail and a
 * check rail mean the same thing everywhere in the product.
 */
function scoreStatus(score: number): CheckStatus {
  if (score >= 85) return 'pass';
  if (score >= 50) return 'warning';
  return 'fail';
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

  // The spread of scores says more than the average does, so the bar under the
  // average counts pages by band rather than repeating the number.
  const spread = scanned.reduce(
    (acc, item) => {
      const status = scoreStatus(item.report?.score ?? 0);
      if (status === 'pass') acc.passed += 1;
      else if (status === 'warning') acc.warnings += 1;
      else acc.failed += 1;
      return acc;
    },
    { passed: 0, warnings: 0, failed: 0 }
  );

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
      sitewide: ranked
        .filter(([, n]) => scanned.length > 1 && n === scanned.length)
        .map(([label]) => label),
      top: ranked[0] ? { label: ranked[0][0], count: ranked[0][1] } : null,
    };
  })();

  return (
    <div className="py-12">
      <header className="mb-12">
        <p className="eyebrow">Compare pages</p>
        {/*
          This panel stays mounted while other tabs are shown so a running batch
          is not discarded. Its heading is rendered as an H1 only when the panel
          is the visible view, because two H1 elements in one document is exactly
          the fault this tool reports on other people's pages.
        */}
        {active ? (
          <h1 className="mt-2 text-title font-bold text-ink">Batch scan</h1>
        ) : (
          <p className="mt-2 text-title font-bold text-ink">Batch scan</p>
        )}
        <p className="mt-3 max-w-prose text-base text-ink2">
          Check up to {MAX_URLS} pages in one run. Paste one URL per line, then compare the scores
          side by side.
        </p>
      </header>

      <div className="space-y-8">
        <section className="card-raised p-6">
          <label htmlFor="batch-urls" className="block text-base font-semibold text-ink">
            URLs
          </label>
          <textarea
            id="batch-urls"
            value={input}
            onChange={(event) => onChange({ ...state, input: event.target.value })}
            rows={6}
            spellCheck={false}
            placeholder={'example.com\nexample.com/pricing\nexample.com/blog'}
            className={`field mt-2 resize-y font-mono text-sm ${loading ? 'field-readonly' : ''}`}
            readOnly={loading}
          />

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn-primary tap"
              onClick={run}
              aria-busy={loading}
              disabled={loading || urls.length === 0}
            >
              {loading ? (
                <>
                  <Spinner /> Scanning {Math.min(urls.length, MAX_URLS)} pages
                </>
              ) : (
                `Scan ${urls.length || ''} ${urls.length === 1 ? 'page' : 'pages'}`
                  .replace(/\s+/g, ' ')
                  .trim()
              )}
            </button>
            <span className={`text-caption ${tooMany ? 'text-warn' : 'text-ink3'}`}>
              {urls.length} unique URL{urls.length === 1 ? '' : 's'}
              {tooMany && `, only the first ${MAX_URLS} will run`}
            </span>
          </div>

          {loading && (
            <p className="mt-3 max-w-prose text-caption text-ink3">
              Batches run several pages at once and can take a minute. You can switch tabs and come
              back.
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="mt-6 max-w-prose rounded-lg border border-[color:var(--fail-border)] bg-[color:var(--fail-bg)] px-4 py-3 text-sm font-medium text-fail"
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

            <section className="card-raised p-6" aria-label="Batch insights">
              <div className="grid gap-6 sm:grid-cols-3">
                <div>
                  <p className="eyebrow">Average score</p>
                  <p
                    className="mt-1 text-title font-bold"
                    style={{ color: scoreColor(averageScore) }}
                  >
                    {scanned.length ? averageScore : '—'}
                  </p>
                  {scanned.length > 0 && (
                    <>
                      <div className="mt-2">
                        <StackedBar summary={spread} />
                      </div>
                      <p className="mt-2 text-caption text-ink3">
                        {spread.passed} good · {spread.warnings} fair · {spread.failed} poor
                      </p>
                    </>
                  )}
                </div>
                <div>
                  <p className="eyebrow">Pages scanned</p>
                  <p className="mt-1 text-title font-bold text-ink">
                    {scanned.length}
                    <span className="text-base font-medium text-ink3"> / {items.length}</span>
                  </p>
                </div>
                <div>
                  <p className="eyebrow">Most common failure</p>
                  <p className="mt-1 max-w-prose text-base font-semibold text-ink">
                    {rollup.top
                      ? `${rollup.top.label} (${rollup.top.count})`
                      : 'No shared failures'}
                  </p>
                </div>
              </div>

              {rollup.sitewide.length > 0 && (
                <p
                  className="mt-6 max-w-prose rounded-lg border border-[color:var(--warn-border)] bg-[color:var(--warn-bg)] px-4 py-3 text-sm text-warn"
                  style={statusRail('warning')}
                >
                  <span className="font-semibold">
                    Failing on every page, so likely a template problem:{' '}
                  </span>
                  {rollup.sitewide.join(', ')}
                </p>
              )}

              <button
                type="button"
                className="btn-muted tap mt-6"
                onClick={() => exportBatchCsv(items)}
              >
                Export results CSV
              </button>
            </section>

            <section className="card-raised overflow-hidden" aria-label="Batch results">
              {/*
                relative keeps the absolutely positioned .sr-only spans inside the
                table anchored here instead of to the page, which is what used to
                push the whole document sideways.
              */}
              <div className="relative overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line bg-sunken">
                    <tr>
                      <th scope="col" className="eyebrow whitespace-nowrap px-4 py-3">
                        URL
                      </th>
                      <th scope="col" className="eyebrow whitespace-nowrap px-4 py-3 text-right">
                        Score
                      </th>
                      <th scope="col" className="eyebrow whitespace-nowrap px-4 py-3">
                        Top issue
                      </th>
                      <th scope="col" className="eyebrow whitespace-nowrap px-4 py-3">
                        Response
                      </th>
                      <th scope="col" className="eyebrow whitespace-nowrap px-4 py-3">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      const top = item.report?.recommendations[0];
                      const target = item.report?.finalUrl ?? item.url;
                      const status = item.report ? scoreStatus(item.report.score) : 'fail';
                      return (
                        <tr
                          key={`${item.url}-${index}`}
                          className="border-b border-line last:border-0"
                        >
                          {/*
                            The rail sits on the first cell rather than the row:
                            with collapsed borders a shadow on a <tr> is not
                            reliably painted.
                          */}
                          <td
                            className="max-w-[16rem] truncate px-4 py-3 font-medium text-ink"
                            title={target}
                            style={statusRail(status)}
                          >
                            {shortLabel(target)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {item.ok && item.report ? (
                              <span
                                className="text-base font-bold"
                                style={{ color: scoreColor(item.report.score) }}
                              >
                                {item.report.score}
                              </span>
                            ) : (
                              <span className="text-caption font-semibold text-fail">Failed</span>
                            )}
                          </td>
                          <td className="max-w-[18rem] truncate px-4 py-3 text-ink2">
                            {item.ok ? (top ? top.label : 'No issues found') : item.error}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-ink2">
                            {item.report ? `${item.report.details.loadTimeMs} ms` : '—'}
                          </td>
                          <td className="px-4 py-3">
                            {item.ok && item.report && (
                              <button
                                type="button"
                                className="tap text-sm font-semibold text-primary hover:underline"
                                onClick={() => onOpenReport(target)}
                              >
                                View
                                <span className="sr-only">
                                  {' '}
                                  the report for {shortLabel(target)}
                                </span>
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
    </div>
  );
}

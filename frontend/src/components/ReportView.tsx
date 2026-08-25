import { useMemo, useState } from 'react';
import type { CategoryId, SeoCheck, SeoReport } from '../types/seo';
import { ImpactPill, ScoreBar, ScoreRing, StatusBadge, scoreColor } from './ui';
import { exportReportCsv, exportReportJson } from '../lib/export';

type Filter = 'issues' | 'all' | 'passed';

interface ReportViewProps {
  report: SeoReport;
  previousScore: number | null;
  onRescan: (url: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-ink3">{label}</dt>
      <dd className="truncate text-sm font-semibold text-ink" title={value}>
        {value}
      </dd>
    </div>
  );
}

function CheckRow({ check }: { check: SeoCheck }) {
  const showFix = check.status === 'fail' || check.status === 'warning';
  return (
    <li className="border-b border-line px-4 py-3.5 last:border-0 sm:px-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold text-ink">{check.label}</h4>
          <p className="mt-0.5 text-sm text-ink2">{check.message}</p>
          {check.value !== undefined && check.value !== '' && (
            <p className="mt-2 overflow-x-auto rounded-brand border border-line bg-bg px-2.5 py-1.5 font-mono text-xs text-ink2">
              {String(check.value)}
            </p>
          )}
          {showFix && (
            <p className="mt-2 text-sm text-accent">
              <span className="font-semibold">Fix: </span>
              {check.fix}
            </p>
          )}
        </div>
        <StatusBadge status={check.status} />
      </div>
    </li>
  );
}

export default function ReportView({ report, previousScore, onRescan }: ReportViewProps) {
  const [filter, setFilter] = useState<Filter>('issues');
  const [category, setCategory] = useState<CategoryId | 'all'>('all');
  const [copied, setCopied] = useState(false);

  const visibleChecks = useMemo(() => {
    return report.checks.filter((check) => {
      if (category !== 'all' && check.category !== category) return false;
      if (filter === 'issues') return check.status === 'fail' || check.status === 'warning';
      if (filter === 'passed') return check.status === 'pass';
      return true;
    });
  }, [report.checks, filter, category]);

  const grouped = useMemo(() => {
    const map = new Map<CategoryId, SeoCheck[]>();
    for (const check of visibleChecks) {
      const list = map.get(check.category) ?? [];
      list.push(check);
      map.set(check.category, list);
    }
    return [...map.entries()].sort(
      (a, b) =>
        report.categories.findIndex((c) => c.id === a[0]) - report.categories.findIndex((c) => c.id === b[0])
    );
  }, [visibleChecks, report.categories]);

  const delta = previousScore === null ? null : report.score - previousScore;
  const topFixes = report.recommendations.slice(0, 6);

  const copyLink = async () => {
    const link = `${window.location.origin}/?url=${encodeURIComponent(report.finalUrl)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="animate-fade-up space-y-6 pb-16">
      {/* Summary */}
      <section className="card p-6 sm:p-8" aria-labelledby="report-heading">
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <h2 id="report-heading" className="text-xl font-bold text-ink">
              SEO Report
            </h2>
            <a
              href={report.finalUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-1 block truncate text-sm font-medium text-accent hover:underline"
            >
              {report.finalUrl}
            </a>
            <p className="mt-1 text-sm text-ink3">
              Scanned {new Date(report.scannedAt).toLocaleString()}
              {report.cached && ' · cached result'}
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-sm sm:justify-start">
              <span className="font-semibold" style={{ color: scoreColor(report.score) }}>
                {report.rating.label}. {report.rating.summary}
              </span>
              {delta !== null && delta !== 0 && (
                <span
                  className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold"
                  style={{ color: delta > 0 ? 'var(--primary)' : 'var(--danger)' }}
                >
                  {delta > 0 ? '▲' : '▼'} {Math.abs(delta)} since last scan
                </span>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-sm sm:justify-start">
              <span className="font-semibold text-primary-dark">{report.summary.passed} passed</span>
              <span className="font-semibold text-warning">{report.summary.warnings} warnings</span>
              <span className="font-semibold text-danger">{report.summary.failed} issues</span>
              <span className="text-ink3">{report.summary.total} checks run</span>
            </div>
          </div>

          <ScoreRing score={report.score} label="out of 100" />
        </div>

        <div className="no-print mt-6 flex flex-wrap gap-2 border-t border-line pt-5">
          <button type="button" className="btn-outline" onClick={() => onRescan(report.finalUrl)}>
            Re-scan
          </button>
          <button type="button" className="btn-muted" onClick={copyLink}>
            {copied ? 'Link copied' : 'Copy link'}
          </button>
          <button type="button" className="btn-muted" onClick={() => exportReportCsv(report)}>
            Export CSV
          </button>
          <button type="button" className="btn-muted" onClick={() => exportReportJson(report)}>
            Export JSON
          </button>
          <button type="button" className="btn-muted" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </section>

      {/* Page facts */}
      <section className="card p-5 sm:p-6" aria-label="Page facts">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Fact label="Status" value={String(report.details.statusCode)} />
          <Fact label="Response" value={`${report.details.loadTimeMs} ms`} />
          <Fact label="HTML size" value={formatBytes(report.details.htmlBytes)} />
          <Fact label="Words" value={String(report.details.wordCount)} />
          <Fact
            label="Links"
            value={`${report.details.links.internal} internal / ${report.details.links.external} external`}
          />
          <Fact label="Redirects" value={String(Math.max(0, report.details.redirectChain.length - 1))} />
        </dl>
        {report.details.blockedAiCrawlers.length > 0 && (
          <p className="mt-4 rounded-brand border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-sm text-warning">
            <span className="font-semibold">AI crawlers blocked: </span>
            {report.details.blockedAiCrawlers.join(', ')}
          </p>
        )}
      </section>

      {/* Category scores */}
      <section className="card p-5 sm:p-6" aria-labelledby="categories-heading">
        <h3 id="categories-heading" className="mb-4 text-lg font-semibold text-ink">
          Score by category
        </h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {report.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id);
                setFilter('all');
              }}
              className="rounded-brand border border-line p-3 text-left transition-colors hover:border-primary"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-ink">{cat.label}</span>
                <span className="text-lg font-bold" style={{ color: scoreColor(cat.score) }}>
                  {cat.score}
                </span>
              </div>
              <div className="mt-2">
                <ScoreBar score={cat.score} />
              </div>
              <p className="mt-2 text-xs text-ink3">
                {cat.passed}/{cat.total} passed
                {cat.failed > 0 && ` · ${cat.failed} issue${cat.failed === 1 ? '' : 's'}`}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* Priority fixes */}
      {topFixes.length > 0 && (
        <section className="card p-5 sm:p-6" aria-labelledby="fixes-heading">
          <h3 id="fixes-heading" className="text-lg font-semibold text-ink">
            Priority fixes
          </h3>
          <p className="mt-1 text-sm text-ink3">
            Ordered by impact. Clearing the failures first moves the score most.
          </p>
          <ol className="mt-4 space-y-3">
            {topFixes.map((rec, index) => (
              <li key={rec.id} className="rounded-brand border border-line p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface2 text-xs font-bold text-primary-dark">
                    {index + 1}
                  </span>
                  <span className="font-semibold text-ink">{rec.label}</span>
                  <ImpactPill impact={rec.impact} />
                  <StatusBadge status={rec.status} />
                </div>
                <p className="mt-2 text-sm text-ink2">{rec.message}</p>
                <p className="mt-1.5 text-sm text-accent">
                  <span className="font-semibold">Fix: </span>
                  {rec.fix}
                </p>
              </li>
            ))}
          </ol>
          {report.recommendations.length > topFixes.length && (
            <p className="mt-3 text-sm text-ink3">
              {report.recommendations.length - topFixes.length} more items appear in the full check list below.
            </p>
          )}
        </section>
      )}

      {/* All checks */}
      <section className="card overflow-hidden" aria-labelledby="checks-heading">
        <div className="flex flex-col gap-4 border-b border-line p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <h3 id="checks-heading" className="text-lg font-semibold text-ink">
            All checks
          </h3>
          <div className="no-print flex flex-wrap items-center gap-2">
            <div className="flex rounded-brand border border-line p-0.5" role="group" aria-label="Filter checks">
              {(['issues', 'all', 'passed'] as Filter[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setFilter(option)}
                  aria-pressed={filter === option}
                  className={`rounded-[6px] px-3 py-1 text-sm font-semibold capitalize transition-colors ${
                    filter === option ? 'bg-surface2 text-primary-dark' : 'text-ink2 hover:text-ink'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="category-filter">
              Category
            </label>
            <select
              id="category-filter"
              value={category}
              onChange={(event) => setCategory(event.target.value as CategoryId | 'all')}
              className="rounded-brand border border-line bg-surface px-3 py-1.5 text-sm text-ink"
            >
              <option value="all">All categories</option>
              {report.categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {grouped.length === 0 ? (
          <p className="p-8 text-center text-ink2">
            Nothing to show with these filters. Every check in this view passed.
          </p>
        ) : (
          grouped.map(([categoryId, checks]) => (
            <div key={categoryId}>
              <h4 className="border-b border-line bg-bg px-4 py-2 text-xs font-bold uppercase tracking-wide text-ink3 sm:px-5">
                {report.categories.find((c) => c.id === categoryId)?.label ?? categoryId}
              </h4>
              <ul>
                {checks.map((check) => (
                  <CheckRow key={check.id} check={check} />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

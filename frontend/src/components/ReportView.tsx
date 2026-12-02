import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CategoryId, Recommendation, SeoCheck, SeoReport } from '../types/seo';
import { ImpactPill, ScoreRing, StackedBar, StatusDot, StatusWord } from './ui';
import { statusRail } from '../lib/status';
import { scoreColor } from '../lib/score';
import { exportReportCsv, exportReportJson } from '../lib/export';
import { loadDoneFixes, safeHost, setDoneFix } from '../lib/history';
import { snippetFor } from '../lib/snippets';
import type { FixSnippet } from '../lib/snippets';

interface ReportViewProps {
  report: SeoReport;
  previousScore: number | null;
  onRescan: (url: string, opts?: { noCache?: boolean }) => void;
}

/** A value long enough to deserve its own line rather than sitting in the sentence. */
const INLINE_VALUE_MAX = 48;

/** How many of the recommendations get the full treatment at the top of the page. */
const TOP_FIXES = 6;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "4 minutes", "2 hours". Used for the age of a cached result. */
function ageWords(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return plural(seconds, 'second', 'seconds');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute', 'minutes');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return plural(hours, 'hour', 'hours');
  return plural(Math.round(hours / 24), 'day', 'days');
}

/**
 * The one place a fix has to be made, in three or four words.
 *
 * `snippet.where` is a full sentence carrying specifics like the character
 * count of a suggested title, which is useful next to the code and useless as a
 * group header. This reduces it to the destination so the six fixes collapse
 * into two or three edits instead of six.
 */
function destinationOf(snippet: FixSnippet | null): string {
  if (!snippet) return 'Elsewhere on the site';
  const where = snippet.where.toLowerCase();
  if (where.includes('robots.txt')) return 'robots.txt';
  if (where.includes('llms.txt')) return 'llms.txt';
  if (where.includes('html element')) return 'The html tag';
  if (where.includes('head')) return 'The page head';
  return 'Site template';
}

interface RankedFix {
  rank: number;
  rec: Recommendation;
  snippet: FixSnippet | null;
  points: number;
}

/**
 * The markup that fixes a check. One control while it is closed, so a fix costs
 * one tab stop rather than two, and the code prints open because a printed
 * report with the fixes stripped out of it is not the deliverable.
 */
function SnippetPanel({
  snippet,
  name,
  onAnnounce,
}: {
  snippet: FixSnippet;
  name: string;
  onAnnounce: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const codeId = useId();
  const fallbackId = useId();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet.code);
      setCopyState('copied');
      onAnnounce(`Copied the fix for ${name}.`);
      window.setTimeout(() => setCopyState('idle'), 2000);
    } catch {
      setCopyState('failed');
      onAnnounce('Copying needs a secure connection. The text is shown so you can select it.');
    }
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    onAnnounce(next ? `Markup for ${name} shown.` : `Markup for ${name} hidden.`);
  };

  return (
    <div className="mt-3">
      <div className="no-print flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-muted btn-sm tap"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={codeId}
        >
          {open ? 'Hide the markup' : 'Show the markup'}
        </button>
        <span className="max-w-prose text-caption text-ink3">{snippet.where}</span>
      </div>

      <div id={codeId} hidden={!open} className="print-open mt-3">
        <pre className="code-block whitespace-pre-wrap">
          <code>{snippet.code}</code>
        </pre>
        <button type="button" className="btn-muted btn-sm tap no-print mt-3" onClick={copy}>
          {copyState === 'copied' ? 'Copied' : 'Copy the fix'}
        </button>

        {copyState === 'failed' && (
          <div className="no-print mt-3">
            <label htmlFor={fallbackId} className="text-caption text-ink2">
              Copying needs a secure connection. Select the text below instead.
            </label>
            <textarea
              id={fallbackId}
              readOnly
              rows={Math.min(10, snippet.code.split('\n').length)}
              value={snippet.code}
              onFocus={(event) => event.currentTarget.select()}
              className="field field-readonly mt-2 font-mono text-caption"
            />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One line of evidence. Status is carried by the rail first, then the glyph in
 * its fixed column, then the word, and only then the hue, so failures form a
 * channel the eye can run down.
 */
function CheckRow({
  check,
  report,
  priorityRank,
  onAnnounce,
}: {
  check: SeoCheck;
  report: SeoReport;
  priorityRank: number | undefined;
  onAnnounce: (message: string) => void;
}) {
  const value = check.value === undefined || check.value === '' ? '' : String(check.value);
  const inlineValue = value.length > 0 && value.length <= INLINE_VALUE_MAX;
  const blockValue = value.length > INLINE_VALUE_MAX;
  const needsFix = check.status === 'fail' || check.status === 'warning';

  // The six at the top of the page already carry the message, the fix and the
  // markup. Repeating all of that here cost about a thousand pixels of scroll.
  if (priorityRank !== undefined) {
    return (
      <li
        style={statusRail(check.status)}
        className="print-avoid-break flex items-center gap-4 border-t border-line px-6 py-3"
      >
        <StatusDot status={check.status} />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <h4 className="text-base font-semibold text-ink">{check.label}</h4>
          <a
            href={`#fix-${check.id}`}
            className="tap inline-flex h-6 items-center rounded-full border border-line px-2 text-label text-ink2 hover:border-line-strong hover:text-ink"
          >
            Priority {priorityRank}
          </a>
        </div>
        <StatusWord status={check.status} />
      </li>
    );
  }

  const snippet = needsFix ? snippetFor(check, report) : null;

  return (
    <li
      style={statusRail(check.status)}
      className="print-avoid-break flex items-start gap-4 border-t border-line px-6 py-3"
    >
      <StatusDot status={check.status} />
      <div className="min-w-0 flex-1">
        <h4 className="text-base font-semibold text-ink">{check.label}</h4>
        <p className="max-w-prose text-base text-ink2">
          {check.message}
          {inlineValue && (
            <>
              {' '}
              <code className="break-words font-mono text-caption text-ink">{value}</code>
            </>
          )}
        </p>
        {blockValue && (
          <pre className="code-block mt-2 w-fit max-w-full whitespace-pre-wrap break-words">
            {value}
          </pre>
        )}
        {needsFix && (
          <p className="mt-2 max-w-prose text-base text-ink2">
            <span className="font-semibold text-ink">Fix: </span>
            {check.fix}
          </p>
        )}
        {snippet && <SnippetPanel snippet={snippet} name={check.label} onAnnounce={onAnnounce} />}
      </div>
      <StatusWord status={check.status} />
    </li>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 text-ink3 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
    >
      <path d="M5 8l5 5 5-5" />
    </svg>
  );
}

export default function ReportView({ report, previousScore, onRescan }: ReportViewProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [announcement, setAnnouncement] = useState('');
  // Printing must not silently omit checks a collapsed category is hiding.
  const [printing, setPrinting] = useState(false);
  const panelId = useId();

  // A live region only speaks when its text changes, so copying twice in a row
  // would go unannounced. The zero-width space makes the second one different
  // without changing a word of it.
  const announce = useCallback((message: string) => {
    setAnnouncement((previous) => (previous === message ? `${message}\u200B` : message));
  }, []);

  useEffect(() => {
    // flushSync, because the state change has to be committed to the DOM before
    // the browser takes its snapshot. Without it the print happened first and
    // the collapsed categories never made it onto the page.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  const printNow = () => {
    flushSync(() => setPrinting(true));
    window.print();
    setPrinting(false);
  };

  /* ---------------------------------------------------------------- */
  /* The verdict                                                       */
  /* ---------------------------------------------------------------- */

  const host = safeHost(report.finalUrl);
  const delta = previousScore === null ? null : report.score - previousScore;
  const redirects = Math.max(0, report.details.redirectChain.length - 1);

  const metaLine = [
    String(report.details.statusCode),
    `${report.details.loadTimeMs} ms`,
    formatBytes(report.details.htmlBytes),
    plural(report.details.wordCount, 'word', 'words'),
    `${report.details.links.internal} internal, ${report.details.links.external} external`,
    redirects === 0 ? 'no redirects' : plural(redirects, 'redirect', 'redirects'),
  ].join(' · ');

  // A result seconds old is the scan the reader just asked for, so saying it
  // came from a cache is noise. Older than that and the age is worth stating.
  const cachedAge = useMemo(() => {
    if (!report.cached) return null;
    const ms = Date.now() - new Date(report.scannedAt).getTime();
    return Number.isFinite(ms) && ms >= 30_000 ? ageWords(ms) : null;
  }, [report.cached, report.scannedAt]);

  const shareLink = `${window.location.origin}${window.location.pathname}?url=${encodeURIComponent(report.finalUrl)}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopyState('copied');
      announce('Link to this report copied.');
      window.setTimeout(() => setCopyState('idle'), 2000);
    } catch {
      // The Clipboard API needs a secure context, so fall back to showing the
      // link for manual copying instead of leaving the button lying.
      setCopyState('failed');
      announce('Copying needs a secure connection. The link is shown so you can select it.');
    }
  };

  /* ---------------------------------------------------------------- */
  /* Do these first                                                    */
  /* ---------------------------------------------------------------- */

  const weightById = useMemo(() => {
    const map = new Map<string, number>();
    for (const check of report.checks) map.set(check.id, check.weight);
    return map;
  }, [report.checks]);

  const topFixes = useMemo(
    () => report.recommendations.slice(0, TOP_FIXES),
    [report.recommendations]
  );

  const priorityRanks = useMemo(() => {
    const map = new Map<string, number>();
    topFixes.forEach((rec, index) => map.set(rec.id, index + 1));
    return map;
  }, [topFixes]);

  // Grouped by destination: one edit per file beats six context switches.
  const fixGroups = useMemo(() => {
    const order: string[] = [];
    const groups = new Map<string, RankedFix[]>();

    topFixes.forEach((rec, index) => {
      const snippet = snippetFor(rec, report);
      const where = destinationOf(snippet);
      if (!groups.has(where)) {
        groups.set(where, []);
        order.push(where);
      }
      // A failing check gives back its whole weight, a warning about half of it.
      const weight = weightById.get(rec.id) ?? 0;
      const points = Math.round(weight * (rec.status === 'fail' ? 1 : 0.5));
      groups.get(where)?.push({ rank: index + 1, rec, snippet, points });
    });

    return order.map((where) => ({ where, items: groups.get(where) ?? [] }));
  }, [topFixes, report, weightById]);

  const [doneIds, setDoneIds] = useState<string[]>(() => loadDoneFixes(report.finalUrl));

  useEffect(() => {
    setDoneIds(loadDoneFixes(report.finalUrl));
  }, [report.finalUrl]);

  const doneCount = topFixes.filter((rec) => doneIds.includes(rec.id)).length;

  const toggleDone = (rec: Recommendation, next: boolean) => {
    setDoneIds(setDoneFix(report.finalUrl, rec.id, next));
    const total = doneCount + (next ? 1 : -1);
    announce(
      `${rec.label} ${next ? 'marked done' : 'no longer marked done'}. ${total} of ${topFixes.length} done.`
    );
  };

  /* ---------------------------------------------------------------- */
  /* The evidence                                                      */
  /* ---------------------------------------------------------------- */

  const checksByCategory = useMemo(() => {
    const map = new Map<CategoryId, SeoCheck[]>();
    for (const check of report.checks) {
      const list = map.get(check.category) ?? [];
      list.push(check);
      map.set(check.category, list);
    }
    return map;
  }, [report.checks]);

  // A category holding a failure opens itself. A clean one stays shut, so a
  // near-perfect score reads as eight tidy rows rather than an empty box.
  /*
   * Only the worst category opens. Opening every category that holds a failure
   * turned the section back into the 8,000px wall the disclosures exist to
   * replace, because a page with problems tends to have them everywhere. One
   * open row shows what expanding does; the collapsed rows still carry a score,
   * a bar and the counts, so nothing is hidden, it is just not all shouted at
   * once.
   */
  const defaultOpen = useMemo(
    () =>
      new Set(
        [...report.categories]
          .filter((cat) => cat.failed > 0)
          .sort((a, b) => b.failed - a.failed || (a.score ?? 0) - (b.score ?? 0))
          .slice(0, 1)
          .map((cat) => cat.id)
      ),
    [report.categories]
  );
  const [openCategories, setOpenCategories] = useState<Set<CategoryId>>(defaultOpen);

  useEffect(() => {
    setOpenCategories(defaultOpen);
  }, [defaultOpen]);

  const setCategoryOpen = (id: CategoryId, label: string, next: boolean, count: number) => {
    setOpenCategories((current) => {
      const updated = new Set(current);
      if (next) updated.add(id);
      else updated.delete(id);
      return updated;
    });
    announce(
      next ? `${label} expanded, ${plural(count, 'check', 'checks')} shown.` : `${label} collapsed.`
    );
  };

  return (
    <div className="scroll-mt-20 space-y-8 pb-16">
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      {/* First: the verdict. The one lifted card on the page. */}
      <section className="card-lifted p-6" aria-labelledby="report-title">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">SEO report</p>
            {/*
              tabIndex -1 makes this focusable only in code, which is how the
              scan result moves the reader here. Tab never reaches it, so the
              focus ring would only ever appear on that programmatic move, where
              a full width outline around a hostname reads as a text field.
            */}
            <h1
              id="report-title"
              tabIndex={-1}
              className="mt-2 scroll-mt-20 break-words text-title font-bold text-ink focus:outline-none"
            >
              {host}
            </h1>
            <a
              href={report.finalUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-2 block truncate text-base text-ink2 underline decoration-line-strong underline-offset-2 hover:text-ink"
            >
              {report.finalUrl}
            </a>
            <p className="mt-4 max-w-prose text-base text-ink2">
              <span className="font-semibold text-ink">{report.rating.label}.</span>{' '}
              {report.rating.summary}
            </p>
            {delta !== null && delta !== 0 && (
              <p
                className="mt-3 inline-flex h-6 items-center rounded-full border border-line px-2 text-label"
                style={{ color: delta > 0 ? 'var(--pass)' : 'var(--fail)' }}
              >
                {delta > 0 ? '▲' : '▼'} {Math.abs(delta)} since the last scan of this page
              </p>
            )}
          </div>

          <ScoreRing score={report.score} label="out of 100" />
        </div>

        {/* One row of three counts, backed by the shape of the report. */}
        <div className="mt-6">
          <StackedBar summary={report.summary} />
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-caption">
            <span className="font-semibold" style={{ color: 'var(--pass)' }}>
              {plural(report.summary.passed, 'pass', 'pass')}
            </span>
            <span className="font-semibold" style={{ color: 'var(--warn)' }}>
              {plural(report.summary.warnings, 'warning', 'warnings')}
            </span>
            <span className="font-semibold" style={{ color: 'var(--fail)' }}>
              {plural(report.summary.failed, 'issue', 'issues')}
            </span>
            <span className="text-ink3">
              {plural(report.summary.total, 'check run', 'checks run')}
            </span>
          </p>
        </div>

        {/* This line is Page facts. It does not need a card of its own. */}
        <p className="mt-4 text-caption text-ink3">
          {metaLine}
          {report.details.blockedAiCrawlers.length > 0 && (
            <> · AI crawlers blocked: {report.details.blockedAiCrawlers.join(', ')}</>
          )}
        </p>
        <p className="mt-2 text-caption text-ink3">
          Scanned {new Date(report.scannedAt).toLocaleString()}
        </p>

        {cachedAge && (
          <p className="no-print mt-3 flex flex-wrap items-center gap-3 text-caption text-ink2">
            Reusing a scan from {cachedAge} ago.
            <button
              type="button"
              className="tap font-semibold text-primary underline underline-offset-2"
              onClick={() => onRescan(report.finalUrl, { noCache: true })}
            >
              Re-scan for a fresh fetch
            </button>
          </p>
        )}

        <div className="no-print mt-6 flex flex-wrap gap-3 border-t border-line pt-6">
          <button
            type="button"
            className="btn-primary tap"
            onClick={() => onRescan(report.finalUrl, { noCache: true })}
          >
            Re-scan
          </button>
          <button type="button" className="btn-muted tap" onClick={copyLink}>
            {copyState === 'copied' ? 'Link copied' : 'Copy link'}
          </button>
          <button type="button" className="btn-muted tap" onClick={() => exportReportCsv(report)}>
            Export CSV
          </button>
          <button type="button" className="btn-muted tap" onClick={() => exportReportJson(report)}>
            Export JSON
          </button>
          <button type="button" className="btn-muted tap" onClick={printNow}>
            Print or save as PDF
          </button>
        </div>

        {copyState === 'failed' && (
          <div className="no-print mt-3">
            <label htmlFor="share-link" className="text-caption text-ink2">
              Copying needs a secure connection. Here is the link:
            </label>
            <input
              id="share-link"
              readOnly
              value={shareLink}
              onFocus={(event) => event.currentTarget.select()}
              className="field field-readonly mt-2 font-mono text-caption"
            />
          </div>
        )}
      </section>

      {/* Second: the plan. */}
      {topFixes.length > 0 && (
        <section className="card-raised p-6" aria-labelledby="fixes-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="fixes-heading" className="text-section font-semibold text-ink">
              Do these first
            </h2>
            <p className="text-caption text-ink3">
              {doneCount} of {topFixes.length} done
            </p>
          </div>
          <p className="mt-2 max-w-prose text-base text-ink2">
            Ordered by the points each fix gives back, and grouped by where the change goes so you
            open one file at a time.
          </p>

          {fixGroups.map((group) => (
            <div key={group.where} className="mt-6">
              <h3 className="eyebrow">{group.where}</h3>
              <ol className="mt-3">
                {group.items.map(({ rank, rec, snippet, points }) => {
                  const done = doneIds.includes(rec.id);
                  return (
                    <li
                      key={rec.id}
                      id={`fix-${rec.id}`}
                      className="print-avoid-break flex scroll-mt-20 gap-3 border-t border-line py-4 first:border-t-0 first:pt-2"
                    >
                      <span
                        aria-hidden="true"
                        style={{ fontSize: 16 }}
                        className="mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sunken font-bold leading-none text-ink"
                      >
                        {rank}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-3">
                          <h4
                            className={`text-base font-semibold ${done ? 'text-ink3 line-through' : 'text-ink'}`}
                          >
                            {rec.label}
                          </h4>
                          <ImpactPill impact={rec.impact} />
                          {points > 0 && (
                            <span className="inline-flex h-6 items-center rounded-full border border-line bg-sunken px-2 text-label text-ink2">
                              +{points} pts
                            </span>
                          )}
                          <label className="tap ml-auto inline-flex items-center gap-2 text-caption text-ink2">
                            <input
                              type="checkbox"
                              checked={done}
                              onChange={(event) => toggleDone(rec, event.target.checked)}
                              aria-label={`Done: ${rec.label}`}
                              className="h-4 w-4"
                              style={{ accentColor: 'var(--primary)' }}
                            />
                            Done
                          </label>
                        </div>
                        <p className="mt-2 max-w-prose text-base text-ink2">{rec.message}</p>
                        <p className="mt-2 max-w-prose text-base text-ink2">
                          <span className="font-semibold text-ink">Fix: </span>
                          {rec.fix}
                        </p>
                        {snippet && (
                          <SnippetPanel snippet={snippet} name={rec.label} onAnnounce={announce} />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}

          {report.recommendations.length > topFixes.length && (
            <p className="mt-6 max-w-prose text-caption text-ink3">
              {report.recommendations.length - topFixes.length} more items are waiting in the
              categories below.
            </p>
          )}
        </section>
      )}

      {/* Third: the evidence, as eight disclosures. */}
      <section className="card-raised overflow-hidden" aria-labelledby="evidence-heading">
        <div className="border-b border-line p-6">
          <h2 id="evidence-heading" className="text-section font-semibold text-ink">
            Every check, by category
          </h2>
          <p className="mt-2 max-w-prose text-base text-ink2">
            {plural(report.checks.length, 'check', 'checks')} across {report.categories.length}{' '}
            categories. The category with the most issues is open. Open any other to see its checks.
          </p>
        </div>

        {report.categories.map((cat) => {
          const checks = checksByCategory.get(cat.id) ?? [];
          const open = printing || openCategories.has(cat.id);
          const empty = checks.length === 0;
          const scoreText = cat.score === null ? 'n/a' : String(cat.score);

          return (
            <details
              key={cat.id}
              open={open}
              onToggle={(event) => {
                const next = event.currentTarget.open;
                if (!printing && next !== openCategories.has(cat.id)) {
                  setCategoryOpen(cat.id, cat.label, next, checks.length);
                }
              }}
              className="border-t border-line first:border-t-0"
            >
              <summary className="tap flex cursor-pointer list-none items-center gap-4 px-6 py-4 [&::-webkit-details-marker]:hidden">
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold text-ink">{cat.label}</h3>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <div className="w-24 sm:w-40">
                      <StackedBar summary={cat} height={6} />
                    </div>
                    <span className="text-caption text-ink2">
                      {cat.total === 0 ? (
                        'Nothing on this page needed these checks'
                      ) : (
                        <>
                          {cat.passed} pass · {cat.warnings} warn ·{' '}
                          {plural(cat.failed, 'issue', 'issues')}
                          {cat.total <= 2 && <> · from {plural(cat.total, 'check', 'checks')}</>}
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <span
                  className="text-section font-semibold"
                  style={{ color: cat.score === null ? 'var(--ink3)' : scoreColor(cat.score) }}
                >
                  {scoreText}
                </span>
                <Chevron open={open} />
              </summary>

              <div id={`${panelId}-${cat.id}`} className="pb-2">
                {empty ? (
                  <p className="border-t border-line px-6 py-4 text-base text-ink2">
                    Nothing on this page needed these checks, so there is nothing to fix here.
                  </p>
                ) : (
                  <ul>
                    {checks.map((check) => (
                      <CheckRow
                        key={check.id}
                        check={check}
                        report={report}
                        priorityRank={priorityRanks.get(check.id)}
                        onAnnounce={announce}
                      />
                    ))}
                  </ul>
                )}
              </div>
            </details>
          );
        })}
      </section>
    </div>
  );
}

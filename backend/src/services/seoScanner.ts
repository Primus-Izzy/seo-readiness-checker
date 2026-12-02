import type { SeoReport, CheckResult } from '../types/seo.js';
import {
  buildContext,
  type ContextInput,
  type ProbeOutcome,
  type ScanContext,
  type SiteResources,
} from '../checks/context.js';
import { metaChecks } from '../checks/meta.js';
import { socialChecks } from '../checks/social.js';
import { contentChecks } from '../checks/content.js';
import { crawlChecks } from '../checks/crawl.js';
import { technicalChecks } from '../checks/technical.js';
import { performanceChecks } from '../checks/performance.js';
import { geoChecks } from '../checks/geo.js';
import { accessibilityChecks } from '../checks/accessibility.js';
import { blockedAiCrawlers, parseRobots } from '../checks/robotsParser.js';
import {
  assembleChecks,
  buildRecommendations,
  ratingFor,
  overallScore,
  scoreByCategory,
  summarize,
} from './scoring.js';
import {
  safeFetchPage,
  safeProbe,
  normalizeUrl,
  ROBOTS_MAX_BYTES,
  type FetchOptions,
  type FetchResult,
  type ProbeResult,
} from './urlGuard.js';
import { TtlCache, Semaphore } from './cache.js';

const CHECK_MODULES = [
  metaChecks,
  contentChecks,
  crawlChecks,
  technicalChecks,
  geoChecks,
  socialChecks,
  performanceChecks,
  accessibilityChecks,
];

/** How many schema types the report details list. Every one counts toward the checks. */
const MAX_DETAIL_SCHEMA_TYPES = 20;
const MAX_DETAIL_TYPE_CHARS = 80;

/** Run every check module against an already-parsed page. Pure and testable. */
function runChecks(ctx: ScanContext): CheckResult[] {
  return CHECK_MODULES.flatMap((run) => run(ctx));
}

/** Build a full report from raw page input without touching the network. */
export function analyzePage(input: ContextInput): SeoReport {
  const ctx = buildContext(input);
  const checks = assembleChecks(runChecks(ctx));
  const score = overallScore(checks);

  return {
    url: input.finalUrl,
    finalUrl: ctx.finalUrl,
    scannedAt: new Date().toISOString(),
    cached: false,
    score,
    rating: ratingFor(score),
    summary: summarize(checks),
    categories: scoreByCategory(checks),
    checks,
    recommendations: buildRecommendations(checks),
    details: {
      statusCode: ctx.statusCode,
      redirectChain: ctx.redirectChain,
      loadTimeMs: ctx.loadTimeMs,
      htmlBytes: ctx.htmlBytes,
      contentType: ctx.headers['content-type'] ?? '',
      server: ctx.headers['server'],
      wordCount: ctx.wordCount,
      headings: ctx.headingCounts,
      images: {
        total: ctx.images.total,
        withAlt: ctx.images.withAlt,
        withoutAlt: ctx.images.withoutAlt,
        withDimensions: ctx.images.withDimensions,
        lazy: ctx.images.lazy,
      },
      links: {
        internal: ctx.links.internal,
        external: ctx.links.external,
        nofollow: ctx.links.nofollow,
        empty: ctx.links.empty,
      },
      // The page decides how many types it declares and how long each name is,
      // so the list is capped like every other value taken from the page.
      schemaTypes: ctx.schema.types
        .slice(0, MAX_DETAIL_SCHEMA_TYPES)
        .map((type) =>
          type.length > MAX_DETAIL_TYPE_CHARS ? `${type.slice(0, MAX_DETAIL_TYPE_CHARS)}…` : type
        ),
      blockedAiCrawlers:
        ctx.site.robotsTxt.found && ctx.site.robotsTxt.text
          ? blockedAiCrawlers(ctx.site.robotsTxt.text, ctx.pageUrl.pathname + ctx.pageUrl.search)
          : [],
    },
  };
}

/** Markup where a text file belongs: a catch-all route answering for a missing file. */
export function looksLikeHtml(text: string | undefined): boolean {
  return /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)[\s>]/i.test(text || '');
}

/** A body carrying at least one robots.txt directive. */
function hasRobotsDirective(text: string | undefined): boolean {
  return /^[ \t]*(?:user-agent|disallow|allow|sitemap)[ \t]*:/im.test(text || '');
}

/**
 * Is this probe a real robots.txt? The body decides, not the Content-Type: a CDN
 * that labels a valid file text/html still serves a valid file, and discarding it
 * reported every rule in it as absent. An HTML page with no directive in it is a
 * catch-all route, which proves the server answered, so it counts as absent.
 */
export function robotsOutcome(probe: ProbeResult): ProbeOutcome {
  if (!probe.ok) return probe.outcome;
  if (hasRobotsDirective(probe.text)) return 'found';
  return looksLikeHtml(probe.text) ? 'absent' : 'found';
}

/** llms.txt is Markdown, so only an HTML document in its place is a soft 404. */
export function textFileOutcome(probe: ProbeResult): ProbeOutcome {
  if (!probe.ok) return probe.outcome;
  return looksLikeHtml(probe.text) ? 'absent' : 'found';
}

/**
 * Is this probe a sitemap? XML with a urlset or sitemapindex root, a gzipped
 * file whose contents cannot be inspected here, or a plain text sitemap that
 * lists one URL per line. An HTML page in its place is a soft 404.
 */
export function sitemapOutcome(probe: ProbeResult, url: string): ProbeOutcome {
  if (!probe.ok) return probe.outcome;
  const text = probe.text || '';
  if (/<(?:urlset|sitemapindex)[\s>]/i.test(text)) return 'found';
  if (/\.gz(?:$|\?)/i.test(url) || /gzip/i.test(probe.contentType || '')) return 'found';
  if (/^\s*https?:\/\/\S+\s*$/m.test(text) && !looksLikeHtml(text)) return 'found';
  return 'absent';
}

export async function fetchSiteResources(
  finalUrl: string,
  signal: AbortSignal
): Promise<SiteResources> {
  const origin = new URL(finalUrl).origin;
  const defaultSitemap = `${origin}/sitemap.xml`;

  const [robotsProbe, llmsProbe, faviconProbe] = await Promise.all([
    safeProbe(`${origin}/robots.txt`, { signal, maxBytes: ROBOTS_MAX_BYTES }),
    safeProbe(`${origin}/llms.txt`, { signal }),
    safeProbe(`${origin}/favicon.ico`, { signal }),
  ]);

  const robots = robotsOutcome(robotsProbe);
  const robotsText = robots === 'found' ? (robotsProbe.text ?? '') : '';
  const llms = textFileOutcome(llmsProbe);
  const faviconIsHtml = faviconProbe.ok && /text\/html/i.test(faviconProbe.contentType || '');

  const site: SiteResources = {
    robotsTxt: {
      found: robots === 'found',
      text: robotsText,
      outcome: robots,
      truncated: robotsProbe.truncated,
    },
    sitemap: { found: false, source: 'none', outcome: 'absent' },
    // true once read, false after a real 404 or 410 (or an HTML catch-all),
    // null when the probe could not tell.
    faviconFallback: faviconProbe.ok
      ? !faviconIsHtml
      : faviconProbe.outcome === 'absent'
        ? false
        : null,
    llmsTxt: { found: llms === 'found', outcome: llms },
  };

  // A Sitemap: line proves nothing until the file it names is read.
  let declared: string | undefined;
  let declaredOutcome: ProbeOutcome | undefined;
  const named = robots === 'found' ? parseRobots(robotsText).sitemaps[0] : undefined;
  if (named) {
    try {
      declared = new URL(named, origin).href;
      declaredOutcome = sitemapOutcome(await safeProbe(declared, { signal }), declared);
    } catch {
      declared = named;
      declaredOutcome = 'absent';
    }
    if (declaredOutcome === 'found') {
      site.sitemap = {
        found: true,
        url: declared,
        source: 'robots',
        outcome: 'found',
        declared,
        declaredOutcome,
      };
      return site;
    }
  }

  // No declaration, or one that did not lead anywhere: try the conventional
  // location, unless that is exactly the address that just failed.
  const fallbackOutcome =
    declared === defaultSitemap
      ? declaredOutcome
      : sitemapOutcome(await safeProbe(defaultSitemap, { signal }), defaultSitemap);
  site.sitemap =
    fallbackOutcome === 'found'
      ? {
          found: true,
          url: defaultSitemap,
          source: 'default',
          outcome: 'found',
          declared,
          declaredOutcome,
        }
      : { found: false, source: 'none', outcome: fallbackOutcome, declared, declaredOutcome };
  return site;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
/** Roughly 40 MB of reports, well inside a 512 MB instance. */
const CACHE_MAX_BYTES = 40 * 1024 * 1024;
const MAX_CONCURRENT_SCANS = 4;
/** Scans allowed to wait for a slot. Past this, callers get a prompt 503. */
const MAX_QUEUED_SCANS = 16;
/** How long a scan may wait for a slot before the caller gets a 503. */
const MAX_SCAN_WAIT_MS = 20_000;
/** Whole scan budget: the page fetch plus every site level probe. */
const SCAN_BUDGET_MS = 30_000;

export interface ScanOptions {
  noCache?: boolean;
}

/** The two network steps of a scan. Tests replace them; production never does. */
export interface ScannerDeps {
  fetchPage: (url: string, options: FetchOptions) => Promise<FetchResult>;
  fetchSite: (finalUrl: string, signal: AbortSignal) => Promise<SiteResources>;
}

const NETWORK: ScannerDeps = { fetchPage: safeFetchPage, fetchSite: fetchSiteResources };

export class SeoScanner {
  private static cache = new TtlCache<SeoReport>(CACHE_TTL_MS, CACHE_MAX_ENTRIES, CACHE_MAX_BYTES);
  private static gate = new Semaphore(MAX_CONCURRENT_SCANS, {
    maxQueue: MAX_QUEUED_SCANS,
    maxWaitMs: MAX_SCAN_WAIT_MS,
  });
  /**
   * Scans already running, keyed by canonical URL. Ten batch entries for one
   * URL share a single upstream fetch instead of hammering the target, which
   * the cache cannot do on its own because it is only written on completion.
   */
  private static inFlight = new Map<string, Promise<SeoReport>>();

  private readonly deps: ScannerDeps;

  constructor(deps: Partial<ScannerDeps> = {}) {
    this.deps = { ...NETWORK, ...deps };
  }

  /** Forget every cached and running scan. Tests call this between cases. */
  static clearCache(): void {
    SeoScanner.cache.clear();
    SeoScanner.inFlight.clear();
  }

  /**
   * Reports are handed out as independent copies. The cached object is shared
   * by every later caller, so returning it directly would let one consumer's
   * mutation, or the requested-URL stamp below, leak into everyone else's report.
   */
  private static personalize(report: SeoReport, requestedUrl: string, cached: boolean): SeoReport {
    return { ...structuredClone(report), url: requestedUrl, cached };
  }

  async scan(url: string, options: ScanOptions = {}): Promise<SeoReport> {
    const key = normalizeUrl(url).href;

    if (!options.noCache) {
      const hit = SeoScanner.cache.get(key);
      if (hit) return SeoScanner.personalize(hit, url, true);

      const running = SeoScanner.inFlight.get(key);
      if (running) return SeoScanner.personalize(await running, url, false);
    }

    const { fetchPage, fetchSite } = this.deps;
    const work = SeoScanner.gate.run(async () => {
      const budget = AbortSignal.timeout(SCAN_BUDGET_MS);
      const page = await fetchPage(url, { signal: budget });
      const site = await fetchSite(page.finalUrl, budget);

      return analyzePage({
        html: page.html,
        finalUrl: page.finalUrl,
        headers: page.headers,
        statusCode: page.statusCode,
        redirectChain: page.redirectChain,
        loadTimeMs: page.loadTime,
        htmlBytes: page.size,
        site,
      });
    });

    SeoScanner.inFlight.set(key, work);
    try {
      const report = await work;
      // The cached copy carries the canonical URL, never the caller's raw input.
      SeoScanner.cache.set(key, report);
      return SeoScanner.personalize(report, url, false);
    } finally {
      // A noCache scan may have replaced an earlier entry; only remove our own.
      if (SeoScanner.inFlight.get(key) === work) SeoScanner.inFlight.delete(key);
    }
  }
}

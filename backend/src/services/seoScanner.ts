import type { SeoReport, CheckResult } from '../types/seo.js';
import { buildContext, type ContextInput, type ScanContext, type SiteResources } from '../checks/context.js';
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
import { safeFetchPage, safeProbe, normalizeUrl, ROBOTS_MAX_BYTES } from './urlGuard.js';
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
      schemaTypes: ctx.schema.types,
      blockedAiCrawlers:
        ctx.site.robotsTxt.found && ctx.site.robotsTxt.text
          ? blockedAiCrawlers(ctx.site.robotsTxt.text, ctx.pageUrl.pathname + ctx.pageUrl.search)
          : [],
    },
  };
}

/** An HTML response where a plain text or XML file was expected means a catch-all route. */
function looksLikeSoft404(contentType: string | undefined, text: string | undefined): boolean {
  return /text\/html/i.test(contentType || '') || /^\s*</.test(text || '');
}

async function fetchSiteResources(finalUrl: string, signal: AbortSignal): Promise<SiteResources> {
  const origin = new URL(finalUrl).origin;

  const [robotsProbe, llmsProbe, faviconProbe] = await Promise.all([
    safeProbe(`${origin}/robots.txt`, { signal, maxBytes: ROBOTS_MAX_BYTES }),
    safeProbe(`${origin}/llms.txt`, { signal }),
    safeProbe(`${origin}/favicon.ico`, { signal }),
  ]);

  // A catch-all route serving HTML where a text file belongs is not the file,
  // but it does prove the server answered, so it counts as absent rather than
  // unreadable.
  const robotsIsHtml = robotsProbe.ok && looksLikeSoft404(robotsProbe.contentType, robotsProbe.text);
  const robotsValid = robotsProbe.ok && !robotsIsHtml;
  const llmsIsHtml = llmsProbe.ok && looksLikeSoft404(llmsProbe.contentType, llmsProbe.text);
  const faviconIsHtml = faviconProbe.ok && /text\/html/i.test(faviconProbe.contentType || '');

  const site: SiteResources = {
    robotsTxt: {
      found: robotsValid,
      text: robotsValid ? (robotsProbe.text ?? '') : '',
      outcome: robotsIsHtml ? 'absent' : robotsProbe.outcome,
      truncated: robotsProbe.truncated,
    },
    sitemap: { found: false, source: 'none', outcome: 'absent' },
    faviconFallback: faviconProbe.ok && !faviconIsHtml,
    llmsTxt: {
      found: llmsProbe.ok && !llmsIsHtml,
      outcome: llmsIsHtml ? 'absent' : llmsProbe.outcome,
    },
  };

  const fromRobots = robotsValid ? parseRobots(site.robotsTxt.text).sitemaps[0] : undefined;
  if (fromRobots) {
    site.sitemap = { found: true, url: fromRobots, source: 'robots', outcome: 'found' };
  } else {
    const sitemapProbe = await safeProbe(`${origin}/sitemap.xml`, { signal });
    const isSitemap = sitemapProbe.ok && /<(urlset|sitemapindex)/i.test(sitemapProbe.text || '');
    site.sitemap = isSitemap
      ? { found: true, url: `${origin}/sitemap.xml`, source: 'default', outcome: 'found' }
      : {
          found: false,
          source: 'none',
          // robots.txt was readable and named no sitemap, so absence is a real
          // answer only when the /sitemap.xml probe also got a real answer.
          outcome: sitemapProbe.ok ? 'absent' : sitemapProbe.outcome,
        };
  }

  return site;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
/** Roughly 40 MB of reports, well inside a 512 MB instance. */
const CACHE_MAX_BYTES = 40 * 1024 * 1024;
const MAX_CONCURRENT_SCANS = 4;
/** Whole scan budget: the page fetch plus every site level probe. */
const SCAN_BUDGET_MS = 30_000;

export interface ScanOptions {
  noCache?: boolean;
}

export class SeoScanner {
  private static cache = new TtlCache<SeoReport>(CACHE_TTL_MS, CACHE_MAX_ENTRIES, CACHE_MAX_BYTES);
  private static gate = new Semaphore(MAX_CONCURRENT_SCANS);
  /**
   * Scans already running, keyed by canonical URL. Ten batch entries for one
   * URL share a single upstream fetch instead of hammering the target, which
   * the cache cannot do on its own because it is only written on completion.
   */
  private static inFlight = new Map<string, Promise<SeoReport>>();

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

    const work = SeoScanner.gate.run(async () => {
      const budget = AbortSignal.timeout(SCAN_BUDGET_MS);
      const page = await safeFetchPage(url, { signal: budget });
      const site = await fetchSiteResources(page.finalUrl, budget);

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
      SeoScanner.inFlight.delete(key);
    }
  }
}

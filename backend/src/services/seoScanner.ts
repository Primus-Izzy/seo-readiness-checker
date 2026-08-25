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
import { safeFetchPage, safeProbe, normalizeUrl } from './urlGuard.js';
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
export function runChecks(ctx: ScanContext): CheckResult[] {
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
      blockedAiCrawlers: ctx.site.robotsTxt.found ? blockedAiCrawlers(ctx.site.robotsTxt.text) : [],
    },
  };
}

/** An HTML response where a plain text or XML file was expected means a catch-all route. */
function looksLikeSoft404(contentType: string | undefined, text: string | undefined): boolean {
  return /text\/html/i.test(contentType || '') || /^\s*</.test(text || '');
}

async function fetchSiteResources(finalUrl: string): Promise<SiteResources> {
  const origin = new URL(finalUrl).origin;

  const [robotsProbe, llmsProbe, faviconProbe] = await Promise.all([
    safeProbe(`${origin}/robots.txt`),
    safeProbe(`${origin}/llms.txt`),
    safeProbe(`${origin}/favicon.ico`),
  ]);

  const robotsValid = robotsProbe.ok && !looksLikeSoft404(robotsProbe.contentType, robotsProbe.text);
  const robotsText = robotsValid ? (robotsProbe.text ?? '') : '';

  const site: SiteResources = {
    robotsTxt: { found: robotsValid, text: robotsText },
    sitemap: { found: false, source: 'none' },
    faviconFallback: faviconProbe.ok && !/text\/html/i.test(faviconProbe.contentType || ''),
    llmsTxt: {
      found: llmsProbe.ok && !looksLikeSoft404(llmsProbe.contentType, llmsProbe.text),
    },
  };

  const fromRobots = robotsValid ? parseRobots(robotsText).sitemaps[0] : undefined;
  if (fromRobots) {
    site.sitemap = { found: true, url: fromRobots, source: 'robots' };
  } else {
    const sitemapProbe = await safeProbe(`${origin}/sitemap.xml`);
    if (sitemapProbe.ok && /<(urlset|sitemapindex)/i.test(sitemapProbe.text || '')) {
      site.sitemap = { found: true, url: `${origin}/sitemap.xml`, source: 'default' };
    }
  }

  return site;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const MAX_CONCURRENT_SCANS = 4;

export class SeoScanner {
  private static cache = new TtlCache<SeoReport>(CACHE_TTL_MS, CACHE_MAX_ENTRIES);
  private static gate = new Semaphore(MAX_CONCURRENT_SCANS);

  static clearCache(): void {
    SeoScanner.cache.clear();
  }

  async scan(url: string, options: { noCache?: boolean } = {}): Promise<SeoReport> {
    const key = normalizeUrl(url).href;

    if (!options.noCache) {
      const hit = SeoScanner.cache.get(key);
      if (hit) return { ...hit, cached: true };
    }

    const report = await SeoScanner.gate.run(async () => {
      const page = await safeFetchPage(url);
      const site = await fetchSiteResources(page.finalUrl);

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

    // Report the URL the user asked for, alongside the one actually analyzed.
    report.url = url;
    SeoScanner.cache.set(key, report);
    return report;
  }
}

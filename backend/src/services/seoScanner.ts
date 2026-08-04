import { load, type CheerioAPI } from 'cheerio';
import type { SeoReport, SeoCheck } from '../types/seo.js';
import { safeFetchPage, safeProbe } from './urlGuard.js';

function checkTextLength(
  value: string | undefined,
  checkName: string,
  min: number,
  max: number
): SeoCheck {
  if (!value) {
    return { status: 'fail', message: `${checkName} is missing` };
  }
  const length = value.length;
  if (length < min || length > max) {
    return {
      status: 'warning',
      message: `${checkName} length (${length}) should be between ${min}-${max} characters`,
      value,
    };
  }
  return { status: 'pass', message: `${checkName} is present and optimized`, value };
}

function checkPresence($: CheerioAPI, selector: string, attr: string, checkName: string): SeoCheck {
  const content = $(selector).first().attr(attr);
  if (!content) {
    return { status: 'fail', message: `${checkName} is missing` };
  }
  return { status: 'pass', message: `${checkName} is present`, value: content };
}

/**
 * Analyze already-fetched HTML. Pure function — no network access — so it is
 * directly unit-testable. Site-level checks that need extra requests
 * (robots.txt, sitemap, favicon fallback) start as `info` and are filled in
 * by SeoScanner.scan().
 */
export function analyzeHtml(html: string, finalUrl: string, loadTime: number, size: number): SeoReport {
  const $ = load(html);
  const pageUrl = new URL(finalUrl);

  // Basic meta tags
  const title = checkTextLength($('head title').first().text().trim() || undefined, 'Title', 30, 60);
  const description = checkTextLength(
    $('meta[name="description"]').attr('content')?.trim() || undefined,
    'Description',
    120,
    160
  );
  const viewport = checkPresence($, 'meta[name="viewport"]', 'content', 'Viewport meta tag');

  // Canonical is a <link> and lives in href, not content
  const canonicalHref = $('link[rel="canonical"]').attr('href');
  const canonical: SeoCheck = canonicalHref
    ? { status: 'pass', message: 'Canonical URL is present', value: canonicalHref }
    : { status: 'warning', message: 'No canonical URL declared' };

  // A missing robots meta tag is fine — the default is index,follow.
  const robotsContent = $('meta[name="robots"]').attr('content')?.toLowerCase();
  const robots: SeoCheck = !robotsContent
    ? { status: 'pass', message: 'No robots meta tag (defaults to index, follow)' }
    : robotsContent.includes('noindex')
      ? { status: 'fail', message: 'Robots meta tag blocks indexing (noindex)', value: robotsContent }
      : { status: 'pass', message: 'Robots meta tag allows indexing', value: robotsContent };

  // Open Graph
  const openGraph = {
    title: checkPresence($, 'meta[property="og:title"]', 'content', 'OG Title'),
    description: checkPresence($, 'meta[property="og:description"]', 'content', 'OG Description'),
    image: checkPresence($, 'meta[property="og:image"]', 'content', 'OG Image'),
    url: checkPresence($, 'meta[property="og:url"]', 'content', 'OG URL'),
    type: checkPresence($, 'meta[property="og:type"]', 'content', 'OG Type'),
  };

  // Twitter Card (may use name= or property=)
  const twitterMeta = (key: string, label: string): SeoCheck => {
    const content =
      $(`meta[name="twitter:${key}"]`).attr('content') ||
      $(`meta[property="twitter:${key}"]`).attr('content');
    return content
      ? { status: 'pass', message: `${label} is present`, value: content }
      : { status: 'fail', message: `${label} is missing` };
  };
  const twitterCard = {
    card: twitterMeta('card', 'Twitter Card'),
    title: twitterMeta('title', 'Twitter Title'),
    description: twitterMeta('description', 'Twitter Description'),
    image: twitterMeta('image', 'Twitter Image'),
  };

  // Headings
  const h1Elements = $('h1');
  const h1Check: SeoCheck =
    h1Elements.length === 0
      ? { status: 'fail', message: 'No H1 tag found' }
      : h1Elements.length > 1
        ? {
            status: 'warning',
            message: `Multiple H1 tags found (${h1Elements.length})`,
            value: h1Elements.length,
          }
        : { status: 'pass', message: 'Single H1 tag present', value: h1Elements.first().text().trim() };

  const headingCounts = {
    h1: $('h1').length,
    h2: $('h2').length,
    h3: $('h3').length,
    h4: $('h4').length,
    h5: $('h5').length,
    h6: $('h6').length,
  };
  const structureCheck: SeoCheck =
    headingCounts.h1 > 0 && headingCounts.h2 > 0
      ? { status: 'pass', message: 'Heading structure is present', value: JSON.stringify(headingCounts) }
      : { status: 'warning', message: 'Improve heading structure', value: JSON.stringify(headingCounts) };

  // Content: visible word count (scripts/styles excluded via a separate parse
  // so removal doesn't interfere with the JSON-LD check below)
  const $text = load(html);
  $text('script, style, noscript, template').remove();
  const words = $text('body').text().split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const wordCountCheck: SeoCheck =
    wordCount >= 300
      ? { status: 'pass', message: `Good content length: ${wordCount} words`, value: wordCount }
      : wordCount >= 50
        ? {
            status: 'warning',
            message: `Thin content: ${wordCount} words (300+ recommended)`,
            value: wordCount,
          }
        : { status: 'fail', message: `Very little text content: ${wordCount} words`, value: wordCount };

  // Links: internal vs external. Subdomains of the same site count as
  // internal (en.wikipedia.org is internal to www.wikipedia.org).
  const baseHost = pageUrl.hostname.replace(/^www\./i, '');
  const isInternalHost = (hostname: string): boolean => {
    const h = hostname.replace(/^www\./i, '');
    return h === baseHost || h.endsWith(`.${baseHost}`) || baseHost.endsWith(`.${h}`);
  };
  let internalLinks = 0;
  let externalLinks = 0;
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      if (isInternalHost(resolved.hostname)) internalLinks++;
      else externalLinks++;
    } catch {
      /* unparseable href — ignore */
    }
  });
  const linksCheck: SeoCheck =
    internalLinks > 0
      ? {
          status: 'pass',
          message: `${internalLinks} internal and ${externalLinks} external link(s) found`,
          value: internalLinks + externalLinks,
        }
      : {
          status: 'warning',
          message: 'No internal links found — crawlers discover pages through internal links',
          value: externalLinks,
        };

  // HTTPS — judged from the URL that was actually fetched
  const isHttps = finalUrl.startsWith('https://');
  const httpsCheck: SeoCheck = isHttps
    ? { status: 'pass', message: 'Site uses HTTPS' }
    : { status: 'fail', message: 'Site does not use HTTPS' };

  // Mixed content: http:// subresources on an https page get blocked by browsers
  let mixedContent: SeoCheck;
  if (!isHttps) {
    mixedContent = { status: 'info', message: 'Not applicable — page is not served over HTTPS' };
  } else {
    let insecureCount = 0;
    $('img[src], script[src], iframe[src], video[src], audio[src], source[src], link[rel="stylesheet"][href]').each(
      (_, el) => {
        const attr = $(el).attr('src') || $(el).attr('href') || '';
        if (attr.trim().toLowerCase().startsWith('http://')) insecureCount++;
      }
    );
    mixedContent =
      insecureCount === 0
        ? { status: 'pass', message: 'No mixed content detected' }
        : {
            status: 'fail',
            message: `${insecureCount} insecure (http://) resource(s) on an HTTPS page`,
            value: insecureCount,
          };
  }

  // Favicon — declared in HTML; scan() falls back to probing /favicon.ico
  const faviconHref = $('link[rel]')
    .filter((_, el) => /(^|\s)icon(\s|$)|apple-touch-icon/i.test($(el).attr('rel') || ''))
    .first()
    .attr('href');
  const favicon: SeoCheck = faviconHref
    ? { status: 'pass', message: 'Favicon declared', value: faviconHref }
    : { status: 'warning', message: 'No favicon declared in HTML' };

  // Performance (server-side HTML fetch time — an approximation)
  const loadTimeCheck: SeoCheck =
    loadTime < 3000
      ? { status: 'pass', message: `Fast server response: ${loadTime}ms`, value: loadTime }
      : loadTime < 5000
        ? { status: 'warning', message: `Moderate server response: ${loadTime}ms`, value: loadTime }
        : { status: 'fail', message: `Slow server response: ${loadTime}ms`, value: loadTime };

  const pageSizeKB = Math.round(size / 1024);
  const pageSizeCheck: SeoCheck =
    pageSizeKB < 500
      ? { status: 'pass', message: `Good HTML size: ${pageSizeKB}KB`, value: pageSizeKB }
      : pageSizeKB < 1000
        ? { status: 'warning', message: `Large HTML size: ${pageSizeKB}KB`, value: pageSizeKB }
        : { status: 'fail', message: `Very large HTML size: ${pageSizeKB}KB`, value: pageSizeKB };

  // Images
  const images = $('img');
  const imagesWithAlt = images.filter((_, el) => !!$(el).attr('alt')).length;
  const imagesWithoutAlt = images.length - imagesWithAlt;
  const imageStatus = imagesWithoutAlt === 0 ? 'pass' : imagesWithoutAlt < 3 ? 'warning' : 'fail';

  // Structured data — validate that each JSON-LD block actually parses
  const jsonLdBlocks = $('script[type="application/ld+json"]');
  let structuredDataCheck: SeoCheck;
  if (jsonLdBlocks.length === 0) {
    structuredDataCheck = { status: 'warning', message: 'No structured data found' };
  } else {
    const types: string[] = [];
    let invalid = 0;
    jsonLdBlocks.each((_, el) => {
      try {
        const parsed = JSON.parse($(el).text());
        for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
          const t = item?.['@type'];
          if (typeof t === 'string') types.push(t);
          else if (Array.isArray(t)) types.push(...t.filter((x) => typeof x === 'string'));
        }
      } catch {
        invalid++;
      }
    });
    structuredDataCheck =
      invalid > 0
        ? {
            status: 'warning',
            message: `${jsonLdBlocks.length} JSON-LD block(s) found but ${invalid} contain invalid JSON`,
            value: types.join(', ') || undefined,
          }
        : {
            status: 'pass',
            message: `Structured data found (${jsonLdBlocks.length} schema(s))`,
            value: types.join(', ') || jsonLdBlocks.length,
          };
  }

  // Language
  const langAttr = $('html').attr('lang');
  const langCheck: SeoCheck = langAttr
    ? { status: 'pass', message: `Language declared: ${langAttr}`, value: langAttr }
    : { status: 'warning', message: 'No language declared in HTML tag' };

  // Charset — <meta charset> or legacy http-equiv Content-Type
  const charset =
    $('meta[charset]').attr('charset') ||
    $('meta[http-equiv]')
      .filter((_, el) => ($(el).attr('http-equiv') || '').toLowerCase() === 'content-type')
      .attr('content');
  const charsetCheck: SeoCheck =
    charset && charset.toLowerCase().includes('utf-8')
      ? { status: 'pass', message: 'UTF-8 charset declared', value: charset }
      : { status: 'warning', message: 'UTF-8 charset not found' };

  const report: SeoReport = {
    url: finalUrl,
    scannedAt: new Date().toISOString(),
    score: 0,
    title,
    description,
    viewport,
    canonical,
    robots,
    openGraph,
    twitterCard,
    headings: { h1: h1Check, structure: structureCheck },
    content: {
      wordCount: wordCountCheck,
      links: linksCheck,
      internalLinks,
      externalLinks,
    },
    https: httpsCheck,
    mixedContent,
    favicon,
    robotsTxt: { status: 'info', message: 'Not checked' },
    sitemap: { status: 'info', message: 'Not checked' },
    performance: { loadTime: loadTimeCheck, pageSize: pageSizeCheck },
    images: { withAlt: imagesWithAlt, withoutAlt: imagesWithoutAlt, status: imageStatus },
    structuredData: structuredDataCheck,
    lang: langCheck,
    charset: charsetCheck,
  };

  report.score = calculateScore(report);
  return report;
}

/**
 * Score across every check. `info` checks are excluded from both numerator
 * and denominator (not applicable / not checked).
 */
export function calculateScore(report: SeoReport): number {
  const checks: SeoCheck[] = [
    report.title,
    report.description,
    report.viewport,
    report.canonical,
    report.robots,
    report.openGraph.title,
    report.openGraph.description,
    report.openGraph.image,
    report.openGraph.url,
    report.openGraph.type,
    report.twitterCard.card,
    report.twitterCard.title,
    report.twitterCard.description,
    report.twitterCard.image,
    report.headings.h1,
    report.headings.structure,
    report.content.wordCount,
    report.content.links,
    report.https,
    report.mixedContent,
    report.favicon,
    report.robotsTxt,
    report.sitemap,
    report.performance.loadTime,
    report.performance.pageSize,
    { status: report.images.status, message: '' },
    report.structuredData,
    report.lang,
    report.charset,
  ];

  const scored = checks.filter((check) => check.status !== 'info');
  if (scored.length === 0) return 0;

  const passCount = scored.filter((check) => check.status === 'pass').length;
  const warningCount = scored.filter((check) => check.status === 'warning').length;

  const totalPoints = passCount + warningCount * 0.5;
  return Math.round((totalPoints / scored.length) * 100);
}

/**
 * True only if a `Disallow: /` applies to ALL crawlers (a `User-agent: *`
 * group). A `Disallow: /` aimed at specific bots (GPTBot, etc.) is normal
 * and must not be flagged.
 */
export function robotsBlocksAllCrawlers(robotsTxt: string): boolean {
  let currentAgents: string[] = [];
  let lastLineWasAgent = false;

  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (!lastLineWasAgent) currentAgents = [];
      currentAgents.push(value);
      lastLineWasAgent = true;
    } else {
      lastLineWasAgent = false;
      if (key === 'disallow' && value === '/' && currentAgents.includes('*')) {
        return true;
      }
    }
  }
  return false;
}

/** Site-level checks that require extra network requests. */
async function siteChecks(
  finalUrl: string,
  faviconAlreadyDeclared: boolean
): Promise<{ robotsTxt: SeoCheck; sitemap: SeoCheck; favicon?: SeoCheck }> {
  const origin = new URL(finalUrl).origin;

  const [robotsProbe, faviconProbe] = await Promise.all([
    safeProbe(`${origin}/robots.txt`),
    faviconAlreadyDeclared ? Promise.resolve(null) : safeProbe(`${origin}/favicon.ico`),
  ]);

  // Guard against soft 404s: a robots.txt that comes back as an HTML page
  // is a catch-all route, not a real robots file.
  const isRealRobots =
    robotsProbe.ok &&
    robotsProbe.text !== undefined &&
    !/text\/html/i.test(robotsProbe.contentType || '') &&
    !/^\s*</.test(robotsProbe.text);

  let robotsTxt: SeoCheck;
  let sitemapFromRobots: string | undefined;
  if (isRealRobots && robotsProbe.text !== undefined) {
    sitemapFromRobots = robotsProbe.text.match(/^\s*sitemap:\s*(\S+)/im)?.[1];
    const blocksAll = robotsBlocksAllCrawlers(robotsProbe.text);
    robotsTxt = blocksAll
      ? { status: 'warning', message: 'robots.txt exists but contains "Disallow: /" — this may block all crawling' }
      : { status: 'pass', message: 'robots.txt is present' };
  } else {
    robotsTxt = {
      status: 'warning',
      message: 'No robots.txt found — recommended for controlling crawler access',
    };
  }

  let sitemap: SeoCheck;
  if (sitemapFromRobots) {
    sitemap = { status: 'pass', message: 'Sitemap declared in robots.txt', value: sitemapFromRobots };
  } else {
    const sitemapProbe = await safeProbe(`${origin}/sitemap.xml`);
    sitemap =
      sitemapProbe.ok && /<(urlset|sitemapindex)/i.test(sitemapProbe.text || '')
        ? { status: 'pass', message: 'sitemap.xml is present', value: `${origin}/sitemap.xml` }
        : { status: 'warning', message: 'No XML sitemap found (checked robots.txt and /sitemap.xml)' };
  }

  const result: { robotsTxt: SeoCheck; sitemap: SeoCheck; favicon?: SeoCheck } = { robotsTxt, sitemap };
  if (faviconProbe) {
    // A real favicon serves an image content-type — an HTML response is a soft 404
    const isRealFavicon = faviconProbe.ok && !/text\/html/i.test(faviconProbe.contentType || '');
    result.favicon = isRealFavicon
      ? { status: 'pass', message: 'Favicon found at /favicon.ico', value: '/favicon.ico' }
      : { status: 'warning', message: 'No favicon declared in HTML and none at /favicon.ico' };
  }
  return result;
}

export class SeoScanner {
  async scan(url: string): Promise<SeoReport> {
    const { html, finalUrl, loadTime, size } = await safeFetchPage(url);
    const report = analyzeHtml(html, finalUrl, loadTime, size);

    const site = await siteChecks(finalUrl, report.favicon.status === 'pass');
    report.robotsTxt = site.robotsTxt;
    report.sitemap = site.sitemap;
    if (site.favicon) report.favicon = site.favicon;

    report.score = calculateScore(report);
    return report;
  }
}

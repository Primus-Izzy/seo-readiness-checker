import { load, type CheerioAPI } from 'cheerio';
import type { SeoReport, SeoCheck } from '../types/seo.js';
import { safeFetchPage } from './urlGuard.js';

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
 * directly unit-testable.
 */
export function analyzeHtml(html: string, finalUrl: string, loadTime: number, size: number): SeoReport {
  const $ = load(html);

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
  // Only flag it when it actively blocks indexing.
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

  // HTTPS — judged from the URL that was actually fetched (after normalization
  // and redirects), not the raw user input
  const isHttps = finalUrl.startsWith('https://');
  const httpsCheck: SeoCheck = isHttps
    ? { status: 'pass', message: 'Site uses HTTPS' }
    : { status: 'fail', message: 'Site does not use HTTPS' };

  // Performance (server-side HTML fetch time — an approximation, not a full page load)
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

  // Structured data
  const jsonLd = $('script[type="application/ld+json"]');
  const structuredDataCheck: SeoCheck =
    jsonLd.length > 0
      ? { status: 'pass', message: `Structured data found (${jsonLd.length} schema(s))`, value: jsonLd.length }
      : { status: 'warning', message: 'No structured data found' };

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
    https: httpsCheck,
    performance: { loadTime: loadTimeCheck, pageSize: pageSizeCheck },
    images: { withAlt: imagesWithAlt, withoutAlt: imagesWithoutAlt, status: imageStatus },
    structuredData: structuredDataCheck,
    lang: langCheck,
    charset: charsetCheck,
  };

  report.score = calculateScore(report);
  return report;
}

export function calculateScore(report: SeoReport): number {
  const checks = [
    report.title,
    report.description,
    report.viewport,
    report.canonical,
    report.robots,
    report.openGraph.title,
    report.openGraph.description,
    report.openGraph.image,
    report.openGraph.url,
    report.twitterCard.card,
    report.headings.h1,
    report.headings.structure,
    report.https,
    report.performance.loadTime,
    report.structuredData,
    report.lang,
    report.charset,
  ];

  const passCount = checks.filter((check) => check.status === 'pass').length;
  const warningCount = checks.filter((check) => check.status === 'warning').length;

  const totalPoints = passCount + warningCount * 0.5;
  return Math.round((totalPoints / checks.length) * 100);
}

export class SeoScanner {
  async scan(url: string): Promise<SeoReport> {
    const { html, finalUrl, loadTime, size } = await safeFetchPage(url);
    return analyzeHtml(html, finalUrl, loadTime, size);
  }
}

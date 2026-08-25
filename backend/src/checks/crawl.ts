import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';
import { blocksAllCrawlers } from './robotsParser.js';

export function crawlChecks(ctx: ScanContext): CheckResult[] {
  const { $, site, headers } = ctx;
  const out: CheckResult[] = [];

  // robots.txt
  if (!site.robotsTxt.found) {
    out.push({
      id: 'robots-txt',
      status: 'warning',
      message: 'No robots.txt found at the site root',
    });
  } else if (blocksAllCrawlers(site.robotsTxt.text)) {
    out.push({
      id: 'robots-txt',
      status: 'fail',
      message: 'robots.txt disallows all crawlers from the entire site',
    });
  } else {
    out.push({ id: 'robots-txt', status: 'pass', message: 'robots.txt is present and does not block the site' });
  }

  // Sitemap
  if (site.sitemap.found && site.sitemap.source === 'robots') {
    out.push({
      id: 'sitemap',
      status: 'pass',
      message: 'Sitemap is declared in robots.txt',
      value: site.sitemap.url,
    });
  } else if (site.sitemap.found) {
    out.push({
      id: 'sitemap',
      status: 'warning',
      message: 'Sitemap exists at /sitemap.xml but is not referenced from robots.txt',
      value: site.sitemap.url,
    });
  } else {
    out.push({
      id: 'sitemap',
      status: 'fail',
      message: 'No XML sitemap found in robots.txt or at /sitemap.xml',
    });
  }

  // X-Robots-Tag response header
  const xRobots = headers['x-robots-tag']?.toLowerCase();
  if (!xRobots) {
    out.push({ id: 'x-robots-tag', status: 'pass', message: 'No X-Robots-Tag header restricting indexing' });
  } else if (xRobots.includes('noindex')) {
    out.push({
      id: 'x-robots-tag',
      status: 'fail',
      message: 'X-Robots-Tag header contains noindex, which blocks indexing regardless of the HTML',
      value: xRobots,
    });
  } else {
    out.push({ id: 'x-robots-tag', status: 'pass', message: 'X-Robots-Tag header allows indexing', value: xRobots });
  }

  // Hreflang
  const hreflangs = $('link[rel="alternate"][hreflang]');
  if (hreflangs.length === 0) {
    out.push({
      id: 'hreflang',
      status: 'info',
      message: 'No hreflang tags, which is expected for a single language site',
    });
  } else {
    const values = hreflangs
      .map((_, el) => ($(el).attr('hreflang') || '').toLowerCase())
      .get()
      .filter(Boolean);
    const hasDefault = values.includes('x-default');
    out.push(
      hasDefault
        ? {
            id: 'hreflang',
            status: 'pass',
            message: `${values.length} hreflang alternates including x-default`,
            value: values.join(', '),
          }
        : {
            id: 'hreflang',
            status: 'warning',
            message: `${values.length} hreflang alternates but no x-default fallback`,
            value: values.join(', '),
          }
    );
  }

  return out;
}

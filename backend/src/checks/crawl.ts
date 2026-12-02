import type { CheckResult } from '../types/seo.js';
import { headerValue, linkByRel, noHeadersCaptured, type ScanContext } from './context.js';
import { blockedAiCrawlers, blocksAllCrawlers, matchedRule, parseRobots } from './robotsParser.js';

/**
 * An hreflang value: x-default, or an ISO 639 language with an optional ISO
 * 15924 script and an optional ISO 3166 or UN M.49 region, separated by hyphens.
 * "en_US" (underscore) and "english" (a name) are the two mistakes seen most.
 */
const HREFLANG_CODE = /^(?:x-default|[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?)$/i;

/** Longest list of offending values quoted in a message. */
const MAX_LISTED = 4;

function listed(values: string[]): string {
  const head = values.slice(0, MAX_LISTED).map((value) => `"${value.slice(0, 40)}"`);
  const rest = values.length - head.length;
  return rest > 0 ? `${head.join(', ')} and ${rest} more` : head.join(', ');
}

/** Directives that carry their own value, so their colon is not a bot prefix. */
const VALUE_DIRECTIVES = new Set(['max-snippet', 'max-image-preview', 'max-video-preview']);

/** Used to find where an unavailable_after date stops and the next directive starts. */
const DIRECTIVE_WORDS =
  'noindex|nofollow|none|index|follow|all|noarchive|nosnippet|nocache|notranslate|noimageindex|indexifembedded|max-[a-z-]+';

interface RobotsDirectives {
  noindex: boolean;
  nofollow: boolean;
  /** The unavailable_after value when it names a date that has already passed. */
  expired?: string;
}

/**
 * Read an X-Robots-Tag header the way a search engine does: a comma separated
 * directive list, optionally prefixed per bot as in "googlebot: noindex", where
 * "none" is shorthand for noindex plus nofollow.
 */
export function readXRobotsTag(raw: string): RobotsDirectives {
  const value = raw.toLowerCase();
  const result: RobotsDirectives = { noindex: false, nofollow: false };

  // An unavailable_after date can contain commas, so pull it out before the
  // directive list is split.
  const dated = value.match(
    new RegExp(`unavailable_after\\s*:\\s*(.+?)\\s*(?=,\\s*(?:${DIRECTIVE_WORDS})\\b|$)`)
  );
  const rest =
    dated && dated.index !== undefined
      ? value.slice(0, dated.index) + value.slice(dated.index + dated[0].length)
      : value;

  if (dated) {
    const when = new Date(dated[1]);
    if (!Number.isNaN(when.getTime()) && when.getTime() < Date.now()) result.expired = dated[1];
  }

  for (const rawToken of rest.split(',')) {
    const token = rawToken.trim();
    if (!token) continue;

    let directive = token;
    const colon = token.indexOf(':');
    if (colon !== -1) {
      const key = token.slice(0, colon).trim();
      // Anything else before a colon is a bot name, and the rule still applies
      // to that bot, so the directive after it is what counts.
      if (!VALUE_DIRECTIVES.has(key)) directive = token.slice(colon + 1).trim();
    }

    if (directive === 'noindex' || directive === 'none') result.noindex = true;
    if (directive === 'nofollow' || directive === 'none') result.nofollow = true;
  }

  return result;
}

export function crawlChecks(ctx: ScanContext): CheckResult[] {
  const { $, site, headers, pageUrl } = ctx;
  const out: CheckResult[] = [];

  // robots.txt, answered for the URL that was actually scanned
  const scannedPath = pageUrl.pathname + pageUrl.search;
  if (!site.robotsTxt.found && site.robotsTxt.outcome === 'unavailable') {
    // The file could not be read, which is not the same as it not existing.
    // Reporting absence here would also hand the AI crawler check a false pass.
    out.push({
      id: 'robots-txt',
      status: 'info',
      message: 'robots.txt could not be read, so crawl rules were not evaluated',
    });
  } else if (!site.robotsTxt.found) {
    out.push({
      id: 'robots-txt',
      status: 'warning',
      message: 'No robots.txt found at the site root',
    });
  } else {
    const parsed = parseRobots(site.robotsTxt.text);
    const rule = matchedRule(parsed, '*', scannedPath);
    const blockedAi = blockedAiCrawlers(site.robotsTxt.text, scannedPath);
    const sitewide = blocksAllCrawlers(site.robotsTxt.text);

    if (rule?.type === 'disallow') {
      out.push({
        id: 'robots-txt',
        status: 'fail',
        message: sitewide
          ? 'robots.txt disallows all crawlers from the entire site'
          : 'robots.txt disallows this URL, so search engines will not crawl it',
        value: `Disallow: ${rule.path}`,
      });
    } else if (sitewide) {
      out.push({
        id: 'robots-txt',
        status: 'warning',
        message: 'robots.txt allows this URL but disallows crawlers from the rest of the site',
      });
    } else if (blockedAi.length > 0) {
      out.push({
        id: 'robots-txt',
        status: 'warning',
        message: `robots.txt allows search crawlers on this URL but blocks ${blockedAi.length} AI crawler(s)`,
        value: blockedAi.join(', '),
      });
    } else if (site.robotsTxt.truncated) {
      out.push({
        id: 'robots-txt',
        status: 'warning',
        message:
          'robots.txt is larger than the 500 KB crawlers read, so later rules were not evaluated',
      });
    } else {
      out.push({
        id: 'robots-txt',
        status: 'pass',
        message: 'robots.txt is present and allows this URL',
      });
    }
  }

  // Sitemap. A Sitemap: line only counts once the file it names has been read,
  // so a declaration pointing at a 404 cannot outscore a working sitemap that
  // simply is not referenced.
  const { declared, declaredOutcome } = site.sitemap;
  const declaredBroken = !!declared && declaredOutcome !== undefined && declaredOutcome !== 'found';

  if (site.sitemap.found && site.sitemap.source === 'robots') {
    out.push({
      id: 'sitemap',
      status: 'pass',
      message: 'Sitemap is declared in robots.txt and could be read',
      value: site.sitemap.url,
    });
  } else if (declaredBroken && declaredOutcome === 'unavailable' && !site.sitemap.found) {
    out.push({
      id: 'sitemap',
      status: 'info',
      message: 'robots.txt names a sitemap, but it could not be read, so it was not evaluated',
      value: declared,
    });
  } else if (declaredBroken && site.sitemap.found) {
    out.push({
      id: 'sitemap',
      status: 'warning',
      message:
        'robots.txt names a sitemap that is not there, but /sitemap.xml exists. Point the Sitemap: line at the real file.',
      value: declared,
    });
  } else if (declaredBroken) {
    out.push({
      id: 'sitemap',
      status: 'fail',
      message:
        'robots.txt names a sitemap, but nothing readable is at that address and /sitemap.xml is missing too',
      value: declared,
    });
  } else if (site.sitemap.found) {
    out.push({
      id: 'sitemap',
      status: 'warning',
      message: 'Sitemap exists at /sitemap.xml but is not referenced from robots.txt',
      value: site.sitemap.url,
    });
  } else if (site.sitemap.outcome === 'unavailable') {
    out.push({
      id: 'sitemap',
      status: 'info',
      message: 'The sitemap could not be read, so it was not evaluated',
    });
  } else {
    out.push({
      id: 'sitemap',
      status: 'fail',
      message: 'No XML sitemap found in robots.txt or at /sitemap.xml',
    });
  }

  // X-Robots-Tag response header
  const xRobots = headerValue(headers, 'x-robots-tag')?.toLowerCase();
  if (!xRobots && noHeadersCaptured(headers)) {
    out.push({
      id: 'x-robots-tag',
      status: 'info',
      message: 'No response headers were captured, so the X-Robots-Tag header was not checked',
    });
  } else if (!xRobots) {
    out.push({
      id: 'x-robots-tag',
      status: 'pass',
      message: 'No X-Robots-Tag header restricting indexing',
    });
  } else {
    const directives = readXRobotsTag(xRobots);
    if (directives.noindex) {
      out.push({
        id: 'x-robots-tag',
        status: 'fail',
        message: 'X-Robots-Tag header blocks indexing regardless of the HTML',
        value: xRobots,
      });
    } else if (directives.expired) {
      out.push({
        id: 'x-robots-tag',
        status: 'fail',
        message: `X-Robots-Tag unavailable_after has passed (${directives.expired}), so the page is dropped from search`,
        value: xRobots,
      });
    } else if (directives.nofollow) {
      out.push({
        id: 'x-robots-tag',
        status: 'warning',
        message:
          'X-Robots-Tag header allows indexing but tells crawlers to ignore every link on the page',
        value: xRobots,
      });
    } else {
      out.push({
        id: 'x-robots-tag',
        status: 'pass',
        message: 'X-Robots-Tag header allows indexing',
        value: xRobots,
      });
    }
  }

  // Hreflang. rel is a token list, so rel="alternate" is matched as a token.
  const alternates = linkByRel($, 'alternate')
    .toArray()
    .filter((el) => el.attribs.hreflang !== undefined)
    .map((el) => ({
      code: (el.attribs.hreflang || '').trim(),
      href: (el.attribs.href || '').trim(),
    }));

  if (alternates.length === 0) {
    out.push({
      id: 'hreflang',
      status: 'info',
      message: 'No hreflang tags, which is expected for a single language site',
    });
  } else {
    const values = alternates.map((alt) => alt.code.toLowerCase()).filter(Boolean);
    const invalid = alternates.map((alt) => alt.code).filter((code) => !HREFLANG_CODE.test(code));
    const withoutHref = alternates.filter((alt) => {
      if (!alt.href) return true;
      try {
        new URL(alt.href, pageUrl);
        return false;
      } catch {
        return true;
      }
    }).length;
    const hasDefault = values.includes('x-default');

    if (invalid.length > 0 || withoutHref > 0) {
      const problems = [
        invalid.length > 0
          ? `${listed(invalid)} ${invalid.length === 1 ? 'is not a valid language code' : 'are not valid language codes'}`
          : '',
        withoutHref > 0 ? `${withoutHref} alternate(s) have no usable href` : '',
      ].filter(Boolean);
      out.push({
        id: 'hreflang',
        status: 'warning',
        message: `Search engines ignore broken hreflang entries: ${problems.join(', and ')}`,
        value: values.join(', '),
      });
    } else if (hasDefault) {
      out.push({
        id: 'hreflang',
        status: 'pass',
        message: `${values.length} hreflang alternates including x-default`,
        value: values.join(', '),
      });
    } else {
      out.push({
        id: 'hreflang',
        status: 'warning',
        message: `${values.length} hreflang alternates but no x-default fallback`,
        value: values.join(', '),
      });
    }
  }

  return out;
}

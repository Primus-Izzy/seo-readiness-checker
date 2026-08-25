import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

type Dom = ScanContext['$'];

/**
 * HTML matches these attribute values case insensitively but the selector engine
 * compares them literally, so filter on the lowercased value instead.
 */
function metaByName($: Dom, name: string) {
  return $('meta[name]').filter((_, el) => ($(el).attr('name') ?? '').trim().toLowerCase() === name);
}

/** rel holds a token list, so rel="alternate canonical" has to match "canonical" too. */
function linkByRel($: Dom, token: string) {
  return $('link[rel]').filter((_, el) =>
    ($(el).attr('rel') ?? '')
      .toLowerCase()
      .split(/\s+/)
      .includes(token)
  );
}

/** One robots directive, split into its name and its optional value. */
interface RobotsDirective {
  name: string;
  value: string;
}

/**
 * Robots directives are comma separated, and a directive may carry a value after a
 * colon, as in "max-snippet:-1" or "unavailable_after: 2024-01-01". A bare list is
 * sometimes written with spaces instead of commas, so split those out as well.
 */
function robotsDirectives(content: string): RobotsDirective[] {
  const out: RobotsDirective[] = [];
  for (const part of content.split(',')) {
    const piece = part.trim();
    if (!piece) continue;
    const colon = piece.indexOf(':');
    if (colon === -1) {
      for (const word of piece.split(/\s+/)) {
        if (word) out.push({ name: word.toLowerCase(), value: '' });
      }
    } else {
      out.push({ name: piece.slice(0, colon).trim().toLowerCase(), value: piece.slice(colon + 1).trim() });
    }
  }
  return out;
}

/** True only when the value parses as a date and that date has already passed. */
function hasPassed(value: string): boolean {
  const at = Date.parse(value);
  return Number.isFinite(at) && at < Date.now();
}

/** The parts of a URL that decide whether two addresses are the same page. */
interface UrlParts {
  scheme: string;
  host: string;
  path: string;
  query: string;
}

function comparableParts(url: URL): UrlParts {
  const query = [...url.searchParams]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('&');
  return {
    scheme: url.protocol,
    host: url.host.replace(/^www\./i, '').toLowerCase(),
    // Paths are case sensitive on most servers, so only the trailing slash is normalised.
    path: url.pathname.replace(/\/+$/, '') || '/',
    query,
  };
}

/** Names every component in which the two URLs disagree, in reading order. */
function urlDifferences(a: URL, b: URL): string[] {
  const left = comparableParts(a);
  const right = comparableParts(b);
  const out: string[] = [];
  if (left.scheme !== right.scheme) out.push('scheme');
  if (left.host !== right.host) out.push('host');
  if (left.path !== right.path) out.push('path');
  if (left.query !== right.query) out.push('query string');
  return out;
}

export function metaChecks(ctx: ScanContext): CheckResult[] {
  const { $, pageUrl } = ctx;
  const out: CheckResult[] = [];

  // Title
  const titleEls = $('head title');
  const title = titleEls.first().text().trim();
  if (!title) {
    out.push({ id: 'title', status: 'fail', message: 'No page title found' });
  } else if (title.length < 30 || title.length > 60) {
    out.push({
      id: 'title',
      status: 'warning',
      message: `Title is ${title.length} characters. Aim for 30 to 60 so it is not truncated in results.`,
      value: title,
    });
  } else {
    out.push({
      id: 'title',
      status: 'pass',
      message: `Title is ${title.length} characters, within the ideal range`,
      value: title,
    });
  }

  out.push(
    titleEls.length > 1
      ? {
          id: 'title-single',
          status: 'fail',
          message: `${titleEls.length} title tags found. Search engines will pick one unpredictably.`,
          value: titleEls.length,
        }
      : { id: 'title-single', status: 'pass', message: 'Exactly one title tag' }
  );

  // Description
  const descEls = metaByName($, 'description');
  const description = descEls.first().attr('content')?.trim();
  if (!description) {
    out.push({ id: 'description', status: 'fail', message: 'No meta description found' });
  } else if (descEls.length > 1) {
    out.push({
      id: 'description',
      status: 'warning',
      message: `${descEls.length} meta descriptions found. Keep only one.`,
      value: description,
    });
  } else if (description.length < 120 || description.length > 160) {
    out.push({
      id: 'description',
      status: 'warning',
      message: `Description is ${description.length} characters. Aim for 120 to 160.`,
      value: description,
    });
  } else {
    out.push({
      id: 'description',
      status: 'pass',
      message: `Description is ${description.length} characters, within the ideal range`,
      value: description,
    });
  }

  // Viewport
  const viewport = metaByName($, 'viewport').first().attr('content')?.trim();
  if (!viewport) {
    out.push({ id: 'viewport', status: 'fail', message: 'No viewport meta tag. The page will not adapt to mobile screens.' });
  } else {
    const lower = viewport.toLowerCase();
    const blocksZoom = /user-scalable\s*=\s*(no|0)/.test(lower) || /maximum-scale\s*=\s*(1(\.0+)?|0)\b/.test(lower);
    const hasDeviceWidth = lower.includes('width=device-width');
    if (blocksZoom) {
      out.push({
        id: 'viewport',
        status: 'warning',
        message: 'Viewport blocks zooming, which fails accessibility guidance',
        value: viewport,
      });
    } else if (!hasDeviceWidth) {
      out.push({
        id: 'viewport',
        status: 'warning',
        message: 'Viewport does not set width=device-width',
        value: viewport,
      });
    } else {
      out.push({ id: 'viewport', status: 'pass', message: 'Viewport is configured for mobile', value: viewport });
    }
  }

  // Canonical
  const canonicalEls = linkByRel($, 'canonical');
  const canonicalHref = canonicalEls.first().attr('href')?.trim();
  let canonicalUrl: URL | null = null;
  if (canonicalHref) {
    try {
      canonicalUrl = new URL(canonicalHref, pageUrl);
    } catch {
      canonicalUrl = null;
    }
  }

  if (canonicalEls.length > 1) {
    out.push({
      id: 'canonical',
      status: 'fail',
      message: `${canonicalEls.length} canonical tags found. Conflicting canonicals are ignored by search engines.`,
      value: canonicalEls.length,
    });
  } else if (!canonicalHref) {
    out.push({ id: 'canonical', status: 'warning', message: 'No canonical URL declared' });
  } else if (!canonicalUrl) {
    out.push({
      id: 'canonical',
      status: 'fail',
      message: 'Canonical URL is not a valid address',
      value: canonicalHref,
    });
  } else if (!/^https?:\/\//i.test(canonicalHref)) {
    out.push({
      id: 'canonical',
      status: 'warning',
      message: 'Canonical is a relative URL. Use the full absolute address.',
      value: canonicalHref,
    });
  } else {
    out.push({ id: 'canonical', status: 'pass', message: 'Canonical URL is present', value: canonicalHref });
  }

  // Canonical target
  if (!canonicalUrl) {
    out.push({ id: 'canonical-self', status: 'info', message: 'No canonical to evaluate' });
  } else {
    const differences = urlDifferences(canonicalUrl, pageUrl);
    if (differences.length === 0) {
      out.push({ id: 'canonical-self', status: 'pass', message: 'Canonical points at this page' });
    } else {
      const named = differences.join(' and ');
      const verb = differences.length > 1 ? 'differ' : 'differs';
      out.push({
        id: 'canonical-self',
        status: 'warning',
        message: `Canonical points at a different URL (${named} ${verb}), so this page will not be indexed on its own`,
        value: canonicalUrl.href,
      });
    }
  }

  // Robots meta. The googlebot variant carries the same directives, so read both.
  const robotsEls = $('meta[name]').filter((_, el) => {
    const name = ($(el).attr('name') ?? '').trim().toLowerCase();
    return name === 'robots' || name === 'googlebot';
  });
  const robotsContents = robotsEls
    .map((_, el) => ($(el).attr('content') ?? '').trim())
    .get()
    .filter((content) => content.length > 0);
  const robotsValue = robotsContents.join(', ');
  const directives = robotsContents.flatMap(robotsDirectives);
  const names = new Set(directives.map((d) => d.name));
  const expired = directives.find((d) => d.name === 'unavailable_after' && hasPassed(d.value));

  if (robotsContents.length === 0) {
    out.push({ id: 'robots-meta', status: 'pass', message: 'No robots meta tag, so the page defaults to index, follow' });
  } else if (names.has('none')) {
    out.push({
      id: 'robots-meta',
      status: 'fail',
      message: 'Robots meta tag says none, which means noindex and nofollow, so this page is kept out of search results',
      value: robotsValue,
    });
  } else if (names.has('noindex')) {
    out.push({
      id: 'robots-meta',
      status: 'fail',
      message: 'Robots meta tag contains noindex, which keeps this page out of search results',
      value: robotsValue,
    });
  } else if (expired) {
    out.push({
      id: 'robots-meta',
      status: 'fail',
      message: `Robots meta tag sets unavailable_after to ${expired.value}, which has passed, so this page is dropped from search results`,
      value: robotsValue,
    });
  } else if (names.has('nofollow')) {
    out.push({
      id: 'robots-meta',
      status: 'warning',
      message: 'Robots meta tag contains nofollow, so links on this page pass no signals',
      value: robotsValue,
    });
  } else {
    out.push({ id: 'robots-meta', status: 'pass', message: 'Robots meta tag allows indexing', value: robotsValue });
  }

  // Language
  const lang = $('html').attr('lang')?.trim();
  out.push(
    lang
      ? { id: 'lang', status: 'pass', message: `Language declared as "${lang}"`, value: lang }
      : { id: 'lang', status: 'warning', message: 'No lang attribute on the html element' }
  );

  // Charset
  const charset =
    $('meta[charset]').attr('charset') ||
    $('meta[http-equiv]')
      .filter((_, el) => ($(el).attr('http-equiv') || '').toLowerCase() === 'content-type')
      .attr('content');
  out.push(
    charset && charset.toLowerCase().includes('utf-8')
      ? { id: 'charset', status: 'pass', message: 'UTF-8 encoding declared', value: charset }
      : { id: 'charset', status: 'warning', message: 'No UTF-8 charset declaration found' }
  );

  // Meta keywords
  const keywords = metaByName($, 'keywords').first().attr('content')?.trim();
  out.push(
    keywords
      ? {
          id: 'meta-keywords',
          status: 'warning',
          message: 'Meta keywords tag is present. It carries no ranking value and reveals your targeting.',
          value: keywords,
        }
      : { id: 'meta-keywords', status: 'pass', message: 'No obsolete meta keywords tag' }
  );

  return out;
}

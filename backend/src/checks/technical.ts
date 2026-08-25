import type { CheckResult } from '../types/seo.js';
import { hasRelToken, linkByRel, type ScanContext } from './context.js';

const CORE_SCHEMA_TYPES = ['Organization', 'WebSite', 'WebPage', 'BreadcrumbList', 'LocalBusiness', 'Article'];
const CORE_SCHEMA_BY_KEY = new Map(CORE_SCHEMA_TYPES.map((t) => [t.toLowerCase(), t]));

/** How many schema types a check value may list before it turns into a count. */
const MAX_LISTED_TYPES = 6;

/**
 * Below this size a compressed response saves nothing, and most servers are
 * configured not to bother. Warning about it would be noise.
 */
const SMALL_RESPONSE_BYTES = 1024;

/**
 * One day. An HSTS policy shorter than this expires between two ordinary visits,
 * so it does not protect the return trip the header exists to protect.
 */
const HSTS_SHORT_MAX_AGE = 86400;

/**
 * Response header names are case insensitive, and a header can arrive as several
 * comma separated values. `ctx.headers` is lower cased when the scanner fetched
 * the page, but analyzePage accepts headers from any caller, so look the name up
 * without assuming the case.
 */
function header(headers: Record<string, string>, name: string): string | undefined {
  const direct = headers[name];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name && typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/** Split a comma separated header value into lower cased tokens. */
function headerTokens(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

/** Keep a value derived from the scanned page short enough to read and to store. */
function short(text: string, limit = 90): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 1)}…`;
}

/** A handful of schema types plus a count, never the whole list. */
function summarizeTypes(types: string[]): string | undefined {
  if (types.length === 0) return undefined;
  const head = types.slice(0, MAX_LISTED_TYPES).map((t) => short(t, 40));
  const rest = types.length - head.length;
  return rest > 0 ? `${head.join(', ')} and ${rest} more` : head.join(', ');
}

// ------------------------------------------------------------------ mixed content

const INSECURE_URL = /^http:\/\//i;

/** http:// candidates inside a srcset or imagesrcset descriptor list. */
const INSECURE_IN_SRCSET = /(?:^|[\s,])(http:\/\/[^\s,]+)/gi;

/**
 * Elements whose URL attribute makes the browser fetch a subresource. A picture
 * `source`, an `embed`, an `object` and a video `poster` are all as blockable as
 * an `img`, and an http:// form action is submitted in the clear.
 */
const SRC_SELECTOR =
  'img[src], script[src], iframe[src], frame[src], video[src], audio[src], source[src], embed[src], track[src], input[type="image"][src]';

/** rel tokens on a `<link>` that make the browser fetch the target. */
const FETCHING_LINK_RELS = ['stylesheet', 'preload', 'prefetch', 'modulepreload', 'prerender'];

/** Stop collecting once the point is made, so a hostile page cannot grow the report. */
const MAX_INSECURE_TRACKED = 100;

function collectInsecureUrls(ctx: ScanContext): string[] {
  const { $ } = ctx;
  const found = new Set<string>();

  const add = (raw: string | undefined) => {
    if (found.size >= MAX_INSECURE_TRACKED) return;
    const url = (raw || '').trim();
    if (url && INSECURE_URL.test(url)) found.add(url);
  };

  const addFromSrcset = (raw: string | undefined) => {
    if (!raw) return;
    for (const match of raw.matchAll(INSECURE_IN_SRCSET)) add(match[1]);
  };

  $(SRC_SELECTOR).each((_, el) => add($(el).attr('src')));
  $('object[data]').each((_, el) => add($(el).attr('data')));
  $('video[poster]').each((_, el) => add($(el).attr('poster')));
  $('form[action]').each((_, el) => add($(el).attr('action')));

  $('img[srcset], source[srcset]').each((_, el) => addFromSrcset($(el).attr('srcset')));
  $('link[imagesrcset]').each((_, el) => addFromSrcset($(el).attr('imagesrcset')));

  $('link[href]').each((_, el) => {
    const rel = $(el).attr('rel');
    if (FETCHING_LINK_RELS.some((token) => hasRelToken(rel, token))) add($(el).attr('href'));
  });

  return [...found];
}

// ------------------------------------------------------------------ HSTS

/**
 * max-age is the only directive that decides anything. A header with no max-age
 * is ignored by browsers, and max-age=0 is the directive that deletes an existing
 * HTTPS-only rule, so neither can count as protection.
 */
function hstsMaxAge(value: string): number | null {
  for (const part of value.split(/[;,]/)) {
    const match = /^\s*max-age\s*=\s*"?(\d+)"?\s*$/i.exec(part);
    if (match) return Number(match[1]);
  }
  return null;
}

// ------------------------------------------------------------------ JSON-LD

/** `https://schema.org/Article` and `schema:Article` both mean `Article`. */
const SCHEMA_PREFIX = /^(?:https?:\/\/(?:www\.)?schema\.org\/)|^schema:/i;

function shortTypeName(type: string): string {
  return type.trim().replace(SCHEMA_PREFIX, '');
}

/**
 * Invisible characters around a JSON-LD payload. `String.prototype.trim` already
 * removes a U+FEFF byte order mark, but it leaves a zero width space or a word
 * joiner in place, and JSON.parse refuses both.
 */
const INVISIBLE_EDGE = /^[\uFEFF\u200B-\u200D\u2060\s]+|[\uFEFF\u200B-\u200D\u2060\s]+$/g;

function collectTypesFrom(value: unknown, out: string[], depth = 0): void {
  if (depth > 8 || out.length > 200) return;

  if (Array.isArray(value)) {
    for (const item of value) collectTypesFrom(item, out, depth + 1);
    return;
  }
  if (!value || typeof value !== 'object') return;

  const node = value as Record<string, unknown>;
  const type = node['@type'];
  if (typeof type === 'string') out.push(shortTypeName(type));
  else if (Array.isArray(type)) {
    for (const t of type) if (typeof t === 'string') out.push(shortTypeName(t));
  }

  // The same containers context.ts follows, so the two views agree.
  if (node['@graph']) collectTypesFrom(node['@graph'], out, depth + 1);
  for (const key of ['author', 'publisher', 'mainEntity', 'itemListElement', 'about']) {
    if (node[key]) collectTypesFrom(node[key], out, depth + 1);
  }
}

/**
 * Recover JSON-LD blocks that only failed to parse because an invisible mark sits
 * next to the payload, which some CMS exports emit and JSON.parse refuses.
 *
 * This runs only when context already reported an invalid block, so a page full
 * of valid schema is never parsed twice.
 */
function recoverMarkedBlocks(ctx: ScanContext): { recovered: number; types: string[] } {
  const { $ } = ctx;
  const types: string[] = [];
  let recovered = 0;

  $('script')
    .filter((_, el) => ($(el).attr('type') || '').trim().toLowerCase() === 'application/ld+json')
    .each((_, el) => {
      const raw = $(el).text();
      const stripped = raw.replace(INVISIBLE_EDGE, '');
      // Only blocks whose edges hid something trim() leaves behind are worth a second parse.
      if (!stripped || stripped === raw.trim()) return;
      try {
        collectTypesFrom(JSON.parse(stripped), types);
        recovered++;
      } catch {
        // Still invalid for a reason the check should keep reporting.
      }
    });

  return { recovered, types };
}

// ------------------------------------------------------------------ favicon

const ICON_RELS = ['icon', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'mask-icon', 'fluid-icon'];

function declaredIcon(ctx: ScanContext): string | undefined {
  for (const token of ICON_RELS) {
    const href = linkByRel(ctx.$, token)
      .map((_, el) => (ctx.$(el).attr('href') || '').trim())
      .get()
      .find(Boolean);
    if (href) return href;
  }
  return undefined;
}

// ------------------------------------------------------------------ redirects

function summarizeChain(chain: string[]): string | undefined {
  if (chain.length === 0) return undefined;
  if (chain.length <= 3) return chain.map((url) => short(url, 60)).join(' -> ');
  return `${short(chain[0], 50)} -> ${chain.length - 2} more -> ${short(chain[chain.length - 1], 50)}`;
}

// ------------------------------------------------------------------ checks

export function technicalChecks(ctx: ScanContext): CheckResult[] {
  const { isHttps, headers, redirectChain, site, schema, htmlBytes } = ctx;
  const out: CheckResult[] = [];

  // HTTPS
  out.push(
    isHttps
      ? { id: 'https', status: 'pass', message: 'Page is served over HTTPS' }
      : { id: 'https', status: 'fail', message: 'Page is served over plain HTTP' }
  );

  // Mixed content
  if (!isHttps) {
    out.push({ id: 'mixed-content', status: 'info', message: 'Not applicable on an HTTP page' });
  } else {
    const insecure = collectInsecureUrls(ctx);
    out.push(
      insecure.length === 0
        ? { id: 'mixed-content', status: 'pass', message: 'All subresources load over HTTPS' }
        : {
            id: 'mixed-content',
            status: 'fail',
            message: `${insecure.length} http:// reference(s) on an HTTPS page, which browsers block or downgrade`,
            value: insecure.slice(0, 3).map((url) => short(url, 60)).join(', '),
          }
    );
  }

  // HSTS
  const hsts = header(headers, 'strict-transport-security');
  if (!isHttps) {
    out.push({ id: 'hsts', status: 'info', message: 'Not applicable on an HTTP page' });
  } else if (!hsts) {
    out.push({ id: 'hsts', status: 'warning', message: 'No Strict-Transport-Security header' });
  } else {
    const maxAge = hstsMaxAge(hsts);
    if (maxAge === null) {
      out.push({
        id: 'hsts',
        status: 'warning',
        message: 'Strict-Transport-Security carries no max-age, so browsers ignore it',
        value: short(hsts),
      });
    } else if (maxAge === 0) {
      out.push({
        id: 'hsts',
        status: 'warning',
        message: 'Strict-Transport-Security sets max-age=0, which tells browsers to drop the HTTPS-only rule',
        value: short(hsts),
      });
    } else if (maxAge < HSTS_SHORT_MAX_AGE) {
      out.push({
        id: 'hsts',
        status: 'warning',
        message: `Strict-Transport-Security lasts only ${maxAge} seconds, so most return visits are unprotected`,
        value: short(hsts),
      });
    } else {
      out.push({
        id: 'hsts',
        status: 'pass',
        message: `Strict-Transport-Security is set for ${Math.floor(maxAge / 86400)} days`,
        value: short(hsts),
      });
    }
  }

  // MIME sniffing
  const nosniff = headerTokens(header(headers, 'x-content-type-options')).includes('nosniff');
  out.push(
    nosniff
      ? { id: 'content-type-options', status: 'pass', message: 'X-Content-Type-Options is set to nosniff' }
      : { id: 'content-type-options', status: 'warning', message: 'No X-Content-Type-Options: nosniff header' }
  );

  // Compression. `identity` is the explicit "no encoding applied" value, and any
  // other token means the server did compress, even one this check has not heard of.
  const encodingTokens = headerTokens(header(headers, 'content-encoding')).filter((t) => t !== 'identity');
  if (encodingTokens.length > 0) {
    const encoding = encodingTokens.join(', ');
    out.push({
      id: 'compression',
      status: 'pass',
      message: `HTML is compressed with ${short(encoding, 40)}`,
      value: short(encoding, 40),
    });
  } else if (Object.keys(headers).length === 0) {
    out.push({
      id: 'compression',
      status: 'info',
      message: 'No response headers were captured, so compression was not measured',
    });
  } else if (htmlBytes < SMALL_RESPONSE_BYTES) {
    out.push({
      id: 'compression',
      status: 'info',
      message: `The HTML is only ${htmlBytes} bytes, too small for compression to save anything`,
      value: htmlBytes,
    });
  } else {
    out.push({
      id: 'compression',
      status: 'warning',
      message: 'HTML response is not compressed',
    });
  }

  // Redirect chain. redirectChain starts with the requested URL and ends with the
  // final page, so the number of hops is one less than its length.
  const hops = Math.max(0, redirectChain.length - 1);
  const chainValue = summarizeChain(redirectChain);
  if (hops === 0) {
    out.push({ id: 'redirects', status: 'pass', message: 'No redirects before the final page' });
  } else if (hops === 1) {
    out.push({
      id: 'redirects',
      status: 'pass',
      message: 'One redirect, which is normal for canonical host or protocol handling',
      value: chainValue,
    });
  } else if (hops <= 3) {
    out.push({
      id: 'redirects',
      status: 'warning',
      message: `${hops} redirects before the final page`,
      value: chainValue,
    });
  } else {
    out.push({
      id: 'redirects',
      status: 'fail',
      message: `${hops} redirects before the final page, which wastes crawl budget`,
      value: chainValue,
    });
  }

  // Favicon
  const icon = declaredIcon(ctx);
  if (icon) {
    out.push({ id: 'favicon', status: 'pass', message: 'Favicon is declared in the HTML', value: short(icon, 60) });
  } else if (site.faviconFallback === true) {
    out.push({ id: 'favicon', status: 'pass', message: 'Favicon served at /favicon.ico', value: '/favicon.ico' });
  } else if (site.faviconFallback === false) {
    out.push({
      id: 'favicon',
      status: 'warning',
      message: 'No favicon declared in the HTML, and none served at /favicon.ico',
    });
  } else {
    // Not probed, so /favicon.ico may well exist. Report only what was seen.
    out.push({ id: 'favicon', status: 'warning', message: 'No favicon is declared in the HTML' });
  }

  // Structured data
  const recoverable = schema.invalidCount > 0 ? recoverMarkedBlocks(ctx) : { recovered: 0, types: [] };
  const invalidCount = Math.max(0, schema.invalidCount - recoverable.recovered);
  const types = [...new Set([...schema.types.map(shortTypeName), ...recoverable.types])].filter(Boolean);
  const typeValue = summarizeTypes(types);

  if (schema.blockCount === 0) {
    out.push({ id: 'structured-data', status: 'fail', message: 'No JSON-LD structured data found' });
  } else if (invalidCount > 0) {
    out.push({
      id: 'structured-data',
      status: 'warning',
      message: `${schema.blockCount} JSON-LD block(s) found, but ${invalidCount} contain invalid JSON`,
      value: typeValue,
    });
  } else {
    out.push({
      id: 'structured-data',
      status: 'pass',
      message: `${schema.blockCount} valid JSON-LD block(s)`,
      value: typeValue,
    });
  }

  // Core schema types
  const core = [...new Set(types.map((t) => CORE_SCHEMA_BY_KEY.get(t.toLowerCase())))].filter(
    (t): t is string => !!t
  );
  if (schema.blockCount === 0) {
    out.push({ id: 'schema-core-types', status: 'fail', message: 'No schema types declared' });
  } else if (core.length > 0) {
    out.push({
      id: 'schema-core-types',
      status: 'pass',
      message: `Core schema types present: ${summarizeTypes(core)}`,
      value: summarizeTypes(core),
    });
  } else {
    out.push({
      id: 'schema-core-types',
      status: 'warning',
      message: 'Schema is present but none of the core site or page types are declared',
      value: typeValue,
    });
  }

  return out;
}

import { load, type CheerioAPI } from 'cheerio';
import { cloneNode, isTag, type AnyNode, type Document, type Element } from 'domhandler';

/**
 * How a site level file probe ended.
 *
 * 'found' means the body was read, 'absent' means the server answered 404 or
 * 410, and 'unavailable' means a timeout, a 429, a 5xx, or a network error.
 * A check must never read 'unavailable' as "the file is not there": a robots.txt
 * that timed out is not a robots.txt that allows every AI crawler.
 */
export type ProbeOutcome = 'found' | 'absent' | 'unavailable';

/** Auxiliary site-level resources fetched alongside the page. */
export interface SiteResources {
  robotsTxt: {
    found: boolean;
    text: string;
    outcome?: ProbeOutcome;
    /** true when the file hit the byte cap, so a later rule may be missing. */
    truncated?: boolean;
  };
  /** Sitemap URL if one was found, plus where it came from. */
  sitemap: {
    found: boolean;
    url?: string;
    source: 'robots' | 'default' | 'none';
    outcome?: ProbeOutcome;
    /** The first Sitemap: URL robots.txt names, whether or not it could be read. */
    declared?: string;
    /** What fetching that declared URL returned. A declaration alone proves nothing. */
    declaredOutcome?: ProbeOutcome;
  };
  /**
   * true once /favicon.ico was read, false after a 404 or 410. null when no
   * probe ran (pasted HTML) or it could not tell, so absence is not claimed.
   */
  faviconFallback: boolean | null;
  llmsTxt: { found: boolean; outcome?: ProbeOutcome };
}

export const EMPTY_SITE_RESOURCES: SiteResources = {
  robotsTxt: { found: false, text: '', outcome: 'unavailable' },
  sitemap: { found: false, source: 'none', outcome: 'unavailable' },
  faviconFallback: null,
  llmsTxt: { found: false, outcome: 'unavailable' },
};

/** True when the file was genuinely not published, as opposed to unreadable. */
export function confirmedAbsent(outcome: ProbeOutcome | undefined): boolean {
  return outcome === undefined || outcome === 'absent';
}

/**
 * A response header, looked up without assuming the case of its name. The
 * scanner lower-cases names, but analyzePage accepts headers from any caller.
 * A blank value reads as absent.
 */
export function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  const direct = headers[wanted];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted && typeof value === 'string' && value.trim())
      return value.trim();
  }
  return undefined;
}

/**
 * True when the response carried no headers at all, which is what pasted HTML
 * looks like. A header check then has nothing to read, and saying "no HSTS
 * header" would describe a response that was never received.
 */
export function noHeadersCaptured(headers: Record<string, string>): boolean {
  return Object.keys(headers).length === 0;
}

export interface LinkStats {
  internal: number;
  external: number;
  nofollow: number;
  /** Links whose anchor text is empty and that carry no aria-label or image alt. */
  empty: number;
  /** Links whose anchor text is generic, such as "click here". */
  generic: number;
  externalHosts: Set<string>;
}

export interface ImageStats {
  total: number;
  withAlt: number;
  withoutAlt: number;
  withDimensions: number;
  lazy: number;
}

export interface SchemaData {
  /** All @type values found across every JSON-LD block. */
  types: string[];
  blockCount: number;
  invalidCount: number;
  /** Flattened schema nodes, so checks can look for author, dates, and so on. */
  nodes: Record<string, unknown>[];
}

export interface ScanContext {
  html: string;
  /** Full document. */
  $: CheerioAPI;
  /**
   * The rendered content: a copy of the document with script, style, noscript,
   * template and svg removed. Text, headings, links and images are read here.
   */
  $text: CheerioAPI;
  finalUrl: string;
  pageUrl: URL;
  isHttps: boolean;
  /** Lowercase response header names mapped to values. */
  headers: Record<string, string>;
  statusCode: number;
  redirectChain: string[];
  loadTimeMs: number;
  htmlBytes: number;
  site: SiteResources;

  // Derived once, shared by many checks
  bodyText: string;
  wordCount: number;
  headingCounts: { h1: number; h2: number; h3: number; h4: number; h5: number; h6: number };
  /** Heading levels in document order, for skipped-level detection. */
  headingSequence: number[];
  headingTexts: string[];
  links: LinkStats;
  images: ImageStats;
  schema: SchemaData;
  elementCount: number;
}

/**
 * Attribute lookups that behave the way a browser does.
 *
 * The HTML parser lower-cases attribute *names*, but cheerio compares attribute
 * *values* case sensitively, so `meta[name="description"]` misses
 * `<meta name="Description">` and `meta[property="og:title"]` misses
 * `property="OG:TITLE"`. Search engines treat both of those as the real tag,
 * so the checks have to as well.
 */
export function metaByName($: CheerioAPI, name: string) {
  const wanted = name.trim().toLowerCase();
  return $(metaElements($)).filter(
    (_, el) => (el.attribs.name || '').trim().toLowerCase() === wanted
  );
}

/** Open Graph and other `property`-keyed meta tags, matched case insensitively. */
export function metaByProperty($: CheerioAPI, property: string) {
  const wanted = property.trim().toLowerCase();
  return $(metaElements($)).filter(
    (_, el) => (el.attribs.property || '').trim().toLowerCase() === wanted
  );
}

const metaCache = new WeakMap<CheerioAPI, Element[]>();
const linkCache = new WeakMap<CheerioAPI, Element[]>();

/**
 * Every `<meta>` in the document, collected once per parse. The meta, social
 * and GEO checks ask for a dozen different tags, and selecting each one from
 * the root walked the whole document a dozen times.
 */
export function metaElements($: CheerioAPI): Element[] {
  let found = metaCache.get($);
  if (!found) {
    found = $('meta').toArray();
    metaCache.set($, found);
  }
  return found;
}

/** Every `<link>` in the document, collected once per parse. */
export function linkElements($: CheerioAPI): Element[] {
  let found = linkCache.get($);
  if (!found) {
    found = $('link').toArray();
    linkCache.set($, found);
  }
  return found;
}

/**
 * `rel` is a space separated token list, so `rel="alternate canonical"` and
 * `rel="preload stylesheet"` carry the token even though they are not equal to it.
 */
export function hasRelToken(rel: string | undefined, token: string): boolean {
  if (!rel) return false;
  const wanted = token.toLowerCase();
  return rel.trim().toLowerCase().split(/\s+/).includes(wanted);
}

/** `<link>` elements carrying the given rel token, case insensitively. */
export function linkByRel($: CheerioAPI, token: string) {
  return $(linkElements($)).filter((_, el) => hasRelToken(el.attribs.rel, token));
}

const GENERIC_ANCHORS = new Set([
  'click here',
  'here',
  'read more',
  'more',
  'link',
  'this',
  'learn more',
  'continue',
  'details',
  'download',
]);

/**
 * Strip everything that is not a letter or a digit from both ends, so "Read
 * more →", "» Learn more" and "Details ›" all reduce to the phrase itself.
 */
function anchorPhrase(text: string): string {
  return text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Properties that nest one schema node inside another. Google documents an
 * Article carrying its FAQ through mainEntityOfPage or hasPart, and a Question
 * carries its answer in acceptedAnswer, so stopping at mainEntity reported real
 * FAQ markup as missing. Properties such as review are left out on purpose: a
 * review's author did not write the page it sits on.
 */
export const SCHEMA_CONTAINER_KEYS = [
  'author',
  'publisher',
  'mainEntity',
  'mainEntityOfPage',
  'hasPart',
  'itemListElement',
  'about',
  'subjectOf',
  'acceptedAnswer',
  'suggestedAnswer',
  'step',
] as const;

/** JSON-LD is page controlled, so the walk is bounded in depth and in node count. */
const MAX_SCHEMA_DEPTH = 10;
const MAX_SCHEMA_NODES = 2000;

function collectSchemaNodes(value: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > MAX_SCHEMA_DEPTH || out.length >= MAX_SCHEMA_NODES) return;
  if (Array.isArray(value)) {
    for (const item of value) collectSchemaNodes(item, out, depth + 1);
    return;
  }
  if (!value || typeof value !== 'object') return;

  const node = value as Record<string, unknown>;
  out.push(node);

  // Follow @graph and the nesting properties so author, date and answer
  // signals nested inside another node are still visible to checks.
  if (node['@graph']) collectSchemaNodes(node['@graph'], out, depth + 1);
  for (const key of SCHEMA_CONTAINER_KEYS) {
    if (node[key]) collectSchemaNodes(node[key], out, depth + 1);
  }
}

function parseSchema($: CheerioAPI): SchemaData {
  // The type value is matched case insensitively, since `application/LD+JSON`
  // is the same MIME type to a browser but not to a cheerio selector.
  const blocks = $('script').filter(
    (_, el) => ($(el).attr('type') || '').trim().toLowerCase() === 'application/ld+json'
  );
  const nodes: Record<string, unknown>[] = [];
  let invalidCount = 0;

  blocks.each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) {
      invalidCount++;
      return;
    }
    try {
      collectSchemaNodes(JSON.parse(raw), nodes);
    } catch {
      invalidCount++;
    }
  });

  const types: string[] = [];
  for (const node of nodes) {
    const t = node['@type'];
    if (typeof t === 'string') types.push(t);
    else if (Array.isArray(t)) types.push(...t.filter((x): x is string => typeof x === 'string'));
  }

  return {
    types: [...new Set(types)],
    blockCount: blocks.length,
    invalidCount,
    nodes,
  };
}

function isInternalHost(hostname: string, baseHost: string): boolean {
  const h = hostname.replace(/^www\./i, '').toLowerCase();
  // Only the page's own host and its subdomains count as internal. The reverse
  // direction (baseHost ends with "." + h) used to be accepted so that
  // blog.example.com could link "up" to example.com, but the same test makes
  // example.co.uk linking to co.uk internal, and telling the two apart needs a
  // public suffix list. Without one, the safe answer is to call an up-level
  // link external: that can undercount internal links on a subdomain, which
  // shows up as a milder verdict, rather than inventing an internal link
  // between two unrelated registrable domains.
  return h === baseHost || h.endsWith(`.${baseHost}`);
}

/** The nearest ancestor (or the node itself) that is an element with this tag name. */
function closestTag(node: AnyNode, tag: string): Element | null {
  for (let current: AnyNode | null = node; current; current = current.parent) {
    if (isTag(current) && current.tagName === tag) return current;
  }
  return null;
}

function analyzeLinks($: CheerioAPI, pageUrl: URL): LinkStats {
  const baseHost = pageUrl.hostname.replace(/^www\./i, '').toLowerCase();
  const stats: LinkStats = {
    internal: 0,
    external: 0,
    nofollow: 0,
    empty: 0,
    generic: 0,
    externalHosts: new Set<string>(),
  };

  // Anchors named by an image's alt text, found in one pass from the root.
  // Calling .find() on each anchor instead is quadratic in the anchor's child
  // count, which a hostile page controls.
  const namedByImage = new Set<Element>();
  $('a img[alt]').each((_, img) => {
    if (!($(img).attr('alt') || '').trim()) return;
    const anchor = closestTag(img, 'a');
    if (anchor) namedByImage.add(anchor);
  });

  $('a[href]').each((_, el) => {
    const $el = $(el);
    const href = ($el.attr('href') || '').trim();
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:|sms:)/i.test(href)) return;

    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;

    if (isInternalHost(resolved.hostname, baseHost)) {
      stats.internal++;
    } else {
      stats.external++;
      stats.externalHosts.add(resolved.hostname.replace(/^www\./i, '').toLowerCase());
    }

    if (/\bnofollow\b/i.test($el.attr('rel') || '')) stats.nofollow++;

    const text = $el.text().replace(/\s+/g, ' ').trim();
    if (!text) {
      const hasLabel =
        !!($el.attr('aria-label') || '').trim() || !!($el.attr('title') || '').trim();
      if (!hasLabel && !namedByImage.has(el)) stats.empty++;
    } else if (GENERIC_ANCHORS.has(anchorPhrase(text))) {
      stats.generic++;
    }
  });

  return stats;
}

/** Split an inline style attribute into lower-cased property/value pairs. */
function parseStyleDeclarations(style: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of style.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .trim()
      .toLowerCase();
    if (prop && value) out.set(prop, value);
  }
  return out;
}

const CSS_LENGTH =
  /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|ex|ch|cm|mm|q|in|pt|pc|vw|vh|vmin|vmax)$/;

/** A value the browser can turn into a fixed box before the image loads. */
function isConcreteLength(value: string): boolean {
  if (value === '0') return true;
  return CSS_LENGTH.test(value);
}

/**
 * Does this inline style reserve layout space before the image arrives?
 *
 * Only a concrete width and height pair, or an aspect-ratio, does. `height:auto`
 * and `max-width:100%` are the standard responsive rule and reserve nothing,
 * which is exactly the markup the layout-shift check exists to flag.
 */
export function styleReservesSpace(style: string | undefined): boolean {
  if (!style) return false;
  const decls = parseStyleDeclarations(style);

  const ratio = decls.get('aspect-ratio');
  if (ratio && ratio !== 'auto') return true;

  const width = decls.get('width');
  const height = decls.get('height');
  return !!width && !!height && isConcreteLength(width) && isConcreteLength(height);
}

/**
 * Reads the text document, so an image inside a <template> is not counted: it
 * is never displayed, and counting it failed client-rendered pages for markup
 * nobody sees. alt="" is a deliberate "decorative" and counts as alt text;
 * alt="   " does not, which keeps these totals in step with the image-alt check.
 */
function analyzeImages($: CheerioAPI): ImageStats {
  const images = $('img');
  let withAlt = 0;
  let withDimensions = 0;
  let lazy = 0;

  images.each((_, el) => {
    const $el = $(el);
    const alt = $el.attr('alt');
    if (alt !== undefined && (alt === '' || alt.trim() !== '')) withAlt++;
    const hasWidth = !!($el.attr('width') || '').trim();
    const hasHeight = !!($el.attr('height') || '').trim();
    if ((hasWidth && hasHeight) || styleReservesSpace($el.attr('style'))) withDimensions++;
    if (($el.attr('loading') || '').toLowerCase() === 'lazy') lazy++;
  });

  return {
    total: images.length,
    withAlt,
    withoutAlt: images.length - withAlt,
    withDimensions,
    lazy,
  };
}

/**
 * Scripts that do not put spaces between words: Han, kana, Thai, Lao, Khmer
 * and Myanmar. A run of these characters is one whitespace token but many words.
 */
const CJK_RANGE = '\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{2fa1f}';
const SEA_RANGE = '\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff';

const UNSPACED_SCRIPT = new RegExp(`[${CJK_RANGE}${SEA_RANGE}]`, 'u');
const CJK_CHARS = new RegExp(`[${CJK_RANGE}]`, 'gu');
const SEA_CHARS = new RegExp(`[${SEA_RANGE}]`, 'gu');

let cachedSegmenter: Intl.Segmenter | null | undefined;

function wordSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter === undefined) {
    try {
      cachedSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
    } catch {
      cachedSegmenter = null;
    }
  }
  return cachedSegmenter;
}

/**
 * Character-count estimate for one unspaced run, used only when the runtime has
 * no Intl.Segmenter. Han and kana average close to two characters per word,
 * Thai and its neighbours closer to three.
 */
export function estimateUnspacedWords(token: string): number {
  const cjk = (token.match(CJK_CHARS) || []).length;
  const sea = (token.match(SEA_CHARS) || []).length;
  const rest = token.length - cjk - sea;
  const estimate = Math.round(cjk / 2) + Math.round(sea / 3) + (rest > 0 ? 1 : 0);
  return Math.max(1, estimate);
}

function countUnspacedWords(token: string): number {
  const segmenter = wordSegmenter();
  if (!segmenter) return estimateUnspacedWords(token);

  let words = 0;
  for (const segment of segmenter.segment(token)) {
    if (segment.isWordLike) words++;
  }
  return words > 0 ? words : 1;
}

/**
 * Count words in a way that does not assume spaces separate them.
 *
 * Whitespace tokens are still one word each, so an English page counts exactly
 * as it always has. A token containing Han, kana, Thai, Lao, Khmer or Myanmar
 * characters is handed to Intl.Segmenter instead, because splitting a Chinese
 * paragraph on spaces reports one word for a thousand characters of content.
 */
export function countWords(text: string): number {
  let count = 0;
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    count += UNSPACED_SCRIPT.test(token) ? countUnspacedWords(token) : 1;
  }
  return count;
}

/** East Asian wide and fullwidth ranges: Hangul, CJK, kana, Yi and fullwidth forms. */
const WIDE_CHAR =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}]/u;

/**
 * Length measured the way a results page truncates it: by width. A Han, kana or
 * Hangul character is about as wide as two Latin ones, so a 24 character
 * Chinese title fills the space of a 48 character English one. Counting raw
 * characters told every well-sized CJK title and description it was too short.
 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE_CHAR.test(char) ? 2 : 1;
  return width;
}

export interface ContextInput {
  html: string;
  finalUrl: string;
  headers?: Record<string, string>;
  statusCode?: number;
  redirectChain?: string[];
  loadTimeMs?: number;
  htmlBytes?: number;
  site?: SiteResources;
}

/**
 * Parse a fetched page once and derive everything the checks need.
 *
 * The text document is a clone of the parsed tree with script, style, noscript,
 * template and svg removed. Cloning costs a fraction of a second parse, which
 * on a 2 MB page is the difference the event loop notices.
 */
export function buildContext(input: ContextInput): ScanContext {
  const { html, finalUrl } = input;
  const $ = load(html);
  const $text = load(cloneNode($.root()[0] as Document, true));
  $text('script, style, noscript, template, svg').remove();

  const pageUrl = new URL(finalUrl);
  const bodyText = $text('body').text().replace(/\s+/g, ' ').trim();
  const wordCount = countWords(bodyText);

  // Headings come from the text document for the same reason images do: a
  // heading inside a <template> is never rendered, so it must not be counted,
  // skipped over, or offered as a question heading.
  const headingCounts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  const headingSequence: number[] = [];
  const headingTexts: string[] = [];
  $text('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const tag = (el as { tagName?: string }).tagName || '';
    const level = Number(tag.replace(/\D/g, ''));
    if (level >= 1 && level <= 6) {
      headingCounts[`h${level}` as keyof typeof headingCounts]++;
      headingSequence.push(level);
      headingTexts.push($text(el).text().replace(/\s+/g, ' ').trim());
    }
  });

  return {
    html,
    $,
    $text,
    finalUrl,
    pageUrl,
    isHttps: pageUrl.protocol === 'https:',
    headers: input.headers ?? {},
    statusCode: input.statusCode ?? 200,
    redirectChain: input.redirectChain ?? [finalUrl],
    loadTimeMs: input.loadTimeMs ?? 0,
    htmlBytes: input.htmlBytes ?? Buffer.byteLength(html, 'utf8'),
    site: input.site ?? EMPTY_SITE_RESOURCES,
    bodyText,
    wordCount,
    headingCounts,
    headingSequence,
    headingTexts,
    links: analyzeLinks($text, pageUrl),
    images: analyzeImages($text),
    schema: parseSchema($),
    elementCount: $('*').length,
  };
}

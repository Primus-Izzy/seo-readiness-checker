import { load, type CheerioAPI } from 'cheerio';

/** Auxiliary site-level resources fetched alongside the page. */
export interface SiteResources {
  robotsTxt: { found: boolean; text: string };
  /** Sitemap URL if one was found, plus where it came from. */
  sitemap: { found: boolean; url?: string; source: 'robots' | 'default' | 'none' };
  /** true/false when /favicon.ico was probed, null when the HTML already declared one. */
  faviconFallback: boolean | null;
  llmsTxt: { found: boolean };
}

export const EMPTY_SITE_RESOURCES: SiteResources = {
  robotsTxt: { found: false, text: '' },
  sitemap: { found: false, source: 'none' },
  faviconFallback: null,
  llmsTxt: { found: false },
};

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
  /** Document with script, style, noscript, and template removed, for text extraction. */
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

function collectSchemaNodes(value: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectSchemaNodes(item, out);
    return;
  }
  if (!value || typeof value !== 'object') return;

  const node = value as Record<string, unknown>;
  out.push(node);

  // Follow @graph and common nested containers so author/date signals nested
  // inside an Article node are still visible to checks.
  if (node['@graph']) collectSchemaNodes(node['@graph'], out);
  for (const key of ['author', 'publisher', 'mainEntity', 'itemListElement', 'about']) {
    if (node[key]) collectSchemaNodes(node[key], out);
  }
}

function parseSchema($: CheerioAPI): SchemaData {
  const blocks = $('script[type="application/ld+json"]');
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
  return h === baseHost || h.endsWith(`.${baseHost}`) || baseHost.endsWith(`.${h}`);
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
      const hasLabel = !!$el.attr('aria-label') || !!$el.attr('title');
      const hasImageAlt = $el.find('img[alt]').filter((_i, img) => !!$(img).attr('alt')).length > 0;
      if (!hasLabel && !hasImageAlt) stats.empty++;
    } else if (GENERIC_ANCHORS.has(text.toLowerCase().replace(/[.!…»>\s]+$/g, ''))) {
      stats.generic++;
    }
  });

  return stats;
}

function analyzeImages($: CheerioAPI): ImageStats {
  const images = $('img');
  let withAlt = 0;
  let withDimensions = 0;
  let lazy = 0;

  images.each((_, el) => {
    const $el = $(el);
    if ($el.attr('alt') !== undefined && $el.attr('alt') !== null) withAlt++;
    const hasWidth = !!$el.attr('width');
    const hasHeight = !!$el.attr('height');
    const styled = /(?:aspect-ratio|height|width)\s*:/i.test($el.attr('style') || '');
    if ((hasWidth && hasHeight) || styled) withDimensions++;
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

/** Parse a fetched page once and derive everything the checks need. */
export function buildContext(input: ContextInput): ScanContext {
  const { html, finalUrl } = input;
  const $ = load(html);
  const $text = load(html);
  $text('script, style, noscript, template, svg').remove();

  const pageUrl = new URL(finalUrl);
  const bodyText = $text('body').text().replace(/\s+/g, ' ').trim();
  const words = bodyText ? bodyText.split(' ').filter(Boolean) : [];

  const headingCounts = {
    h1: $('h1').length,
    h2: $('h2').length,
    h3: $('h3').length,
    h4: $('h4').length,
    h5: $('h5').length,
    h6: $('h6').length,
  };

  const headingSequence: number[] = [];
  const headingTexts: string[] = [];
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const tag = (el as { tagName?: string }).tagName || '';
    const level = Number(tag.replace(/\D/g, ''));
    if (level >= 1 && level <= 6) {
      headingSequence.push(level);
      headingTexts.push($(el).text().replace(/\s+/g, ' ').trim());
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
    wordCount: words.length,
    headingCounts,
    headingSequence,
    headingTexts,
    links: analyzeLinks($, pageUrl),
    images: analyzeImages($),
    schema: parseSchema($),
    elementCount: $('*').length,
  };
}

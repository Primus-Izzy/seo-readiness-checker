import type { SeoReport } from '../types/seo';

/**
 * Copy-paste-ready fixes.
 *
 * Every check in the report ends at prose ("Add a title tag..."). This module
 * turns that prose into the exact text a user can paste, built from what the
 * scan already found: the page title, the H1, the existing social tags, the
 * canonical, and the hostname.
 *
 * SAFETY: every interpolated string comes from the scanned page and is therefore
 * attacker controlled. Attribute values go through escapeAttr, text nodes
 * through escapeHtmlText, JSON-LD through toJsonLd (which escapes < > and & so a
 * title containing a closing script tag cannot end the block), and Markdown link
 * text through escapeMarkdown. Newlines are collapsed everywhere, so a
 * multi-line value cannot forge extra lines in robots.txt or llms.txt.
 */

export interface FixSnippet {
  /** Syntax family, used to label the block. */
  language: 'html' | 'text';
  /** Where the code goes, in one short line. */
  where: string;
  /** The exact text to paste. */
  code: string;
}

/** A check or a recommendation. Only the id decides which snippet applies. */
export interface SnippetSubject {
  id: string;
}

/* ------------------------------------------------------------------ */
/* Escaping                                                            */
/* ------------------------------------------------------------------ */

/** Squash every run of whitespace, including newlines, into one space. */
function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Safe as an HTML text node. */
export function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Safe inside a double-quoted or single-quoted HTML attribute. */
export function escapeAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * JSON, with the three characters that could end the surrounding script block
 * escaped as well, plus the two line separators that are legal in JSON but not
 * in a JavaScript string literal.
 */
export function toJsonLd(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Keep page text from breaking out of a Markdown link label. */
export function escapeMarkdown(value: string): string {
  return collapse(value).replace(/([\\[\]<>])/g, '\\$1');
}

/* ------------------------------------------------------------------ */
/* Reading the report                                                  */
/* ------------------------------------------------------------------ */

/** The string value of a check, or '' when there is none. Counts are ignored. */
function checkValue(report: SeoReport, id: string): string {
  const check = report.checks.find((c) => c.id === id);
  if (!check || typeof check.value !== 'string') return '';
  return collapse(check.value);
}

/** True only when the named check passed. */
function passed(report: SeoReport, id: string): boolean {
  return report.checks.find((c) => c.id === id)?.status === 'pass';
}

/**
 * The H1 text. The h1 check only carries text on its pass branch: when several
 * H1s are present the value is a count, and an H1 with no words is reported as
 * the literal "(empty)".
 */
function pageH1(report: SeoReport): string {
  if (!passed(report, 'h1')) return '';
  const value = checkValue(report, 'h1');
  return value === '(empty)' ? '' : value;
}

interface Site {
  origin: string;
  host: string;
  path: string;
}

/**
 * The scanned address. The backend always returns an absolute finalUrl, so the
 * placeholder below only appears if that contract is broken, and a placeholder
 * host still beats a snippet with an empty href in it.
 */
function readSite(report: SeoReport): Site {
  try {
    const url = new URL(report.finalUrl);
    return { origin: url.origin, host: url.host, path: `${url.pathname}${url.search}` };
  } catch {
    return { origin: 'https://example.com', host: 'example.com', path: '/' };
  }
}

/** "Acme" from "Pricing | Acme", falling back to the first hostname label. */
function brandName(report: SeoReport, site: Site): string {
  const title = checkValue(report, 'title');
  if (title) {
    const parts = title
      .split(/\s+[|\u00b7\u2022\u2013\u2014-]\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
    const last = parts.length > 1 ? parts[parts.length - 1] : '';
    if (last && last.length <= 30) return last;
  }
  const bare = site.host.replace(/^www\./i, '').split(':')[0];
  const label = bare.split('.')[0] || bare;
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : bare;
}

/** The declared language, or "en" as the starting point. */
function pageLang(report: SeoReport): string {
  const lang = checkValue(report, 'lang');
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(lang) ? lang : 'en';
}

/** Cut at a word boundary, without a trailing separator. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  const kept = space > max * 0.6 ? cut.slice(0, space) : cut;
  return kept.replace(/[\s,.;:|-]+$/, '');
}

const TITLE_MAX = 60;

/**
 * A title built from the H1 and the brand, kept inside the 60 characters a
 * search result shows. The brand is appended only when it is not already in the
 * text and there is room for a useful amount of the topic in front of it.
 */
export function suggestedTitle(report: SeoReport): string {
  const site = readSite(report);
  const brand = brandName(report, site);
  const base = pageH1(report) || checkValue(report, 'title') || brand;
  if (!base) return brand;
  if (!brand || base.toLowerCase().includes(brand.toLowerCase())) return clip(base, TITLE_MAX);
  const suffix = ` | ${brand}`;
  if (base.length + suffix.length <= TITLE_MAX) return base + suffix;
  const room = TITLE_MAX - suffix.length;
  return room >= 25 ? clip(base, room) + suffix : clip(base, TITLE_MAX);
}

/** The existing description when it is long enough, otherwise a seeded skeleton. */
function suggestedDescription(report: SeoReport): string {
  const existing = checkValue(report, 'description');
  if (existing.length >= 120) return existing;
  const site = readSite(report);
  const lead = clip(pageH1(report) || checkValue(report, 'title') || brandName(report, site), 60);
  return `${lead}. Say what a reader gets on this page and what to do next. Aim for 120 to 160 characters in total.`;
}

/** The absolute URL this page should claim as its own. */
function selfUrl(report: SeoReport): string {
  const canonical = checkValue(report, 'canonical');
  if (/^https?:\/\//i.test(canonical) && passed(report, 'canonical-self')) return canonical;
  const site = readSite(report);
  return site.origin + site.path;
}

/** An absolute preview image, resolving a relative og:image against the site. */
function previewImage(report: SeoReport, site: Site): string {
  const candidate = checkValue(report, 'og-image') || checkValue(report, 'twitter-image');
  if (candidate) {
    try {
      const resolved = new URL(candidate, site.origin);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') return resolved.href;
    } catch {
      // Not a resolvable address, so fall through to the placeholder.
    }
  }
  return `${site.origin}/og-image.jpg`;
}

const OG_TYPES = new Set([
  'website',
  'article',
  'book',
  'profile',
  'music.song',
  'music.album',
  'music.playlist',
  'music.radio_station',
  'video.movie',
  'video.episode',
  'video.tv_show',
  'video.other',
]);

const TWITTER_CARDS = new Set(['summary', 'summary_large_image', 'app', 'player']);

/* ------------------------------------------------------------------ */
/* Snippet builders                                                    */
/* ------------------------------------------------------------------ */

function titleSnippet(report: SeoReport): FixSnippet {
  const title = suggestedTitle(report);
  return {
    language: 'html',
    where: `One title tag in the head. This one is ${title.length} characters.`,
    code: `<title>${escapeHtmlText(title)}</title>`,
  };
}

function descriptionSnippet(report: SeoReport): FixSnippet {
  const text = suggestedDescription(report);
  return {
    language: 'html',
    where:
      'Goes in the head. Replace the guidance sentence, then keep the line between 120 and 160 characters.',
    code: `<meta name="description" content="${escapeAttr(text)}">`,
  };
}

function canonicalSnippet(report: SeoReport): FixSnippet {
  const site = readSite(report);
  return {
    language: 'html',
    where: 'Goes in the head, one per page, always the full absolute address.',
    code: `<link rel="canonical" href="${escapeAttr(site.origin + site.path)}">`,
  };
}

function viewportSnippet(): FixSnippet {
  return {
    language: 'html',
    where: 'Goes in the head. This value lets the page adapt to a phone and still zoom.',
    code: '<meta name="viewport" content="width=device-width, initial-scale=1">',
  };
}

function langSnippet(report: SeoReport): FixSnippet {
  return {
    language: 'html',
    where: 'Set on the html element itself. Change the code if the page is in another language.',
    code: `<html lang="${escapeAttr(pageLang(report))}">`,
  };
}

function charsetSnippet(): FixSnippet {
  return {
    language: 'html',
    where: 'The first tag inside the head, before the title.',
    code: '<meta charset="utf-8">',
  };
}

function socialSnippet(report: SeoReport): FixSnippet {
  const site = readSite(report);
  const brand = brandName(report, site);
  const title = checkValue(report, 'og-title') || suggestedTitle(report);
  const description = checkValue(report, 'og-description') || suggestedDescription(report);
  const url = selfUrl(report);
  const image = previewImage(report, site);

  const existingType = checkValue(report, 'og-type').toLowerCase();
  const type = OG_TYPES.has(existingType) ? existingType : 'website';

  const existingCard = checkValue(report, 'twitter-card').toLowerCase();
  const card = TWITTER_CARDS.has(existingCard) ? existingCard : 'summary_large_image';

  const meta = (attr: 'property' | 'name', key: string, value: string): string =>
    `<meta ${attr}="${key}" content="${escapeAttr(value)}">`;

  const code = [
    meta('property', 'og:title', title),
    meta('property', 'og:description', description),
    meta('property', 'og:type', type),
    meta('property', 'og:url', url),
    meta('property', 'og:site_name', brand),
    meta('property', 'og:image', image),
    meta('property', 'og:image:alt', `Preview image for ${clip(title, 80)}`),
    meta('name', 'twitter:card', card),
    meta('name', 'twitter:title', title),
    meta('name', 'twitter:description', description),
    meta('name', 'twitter:image', image),
  ].join('\n');

  return {
    language: 'html',
    where:
      'The whole block goes in the head. The image has to be an absolute https address, 1200 by 630 or larger.',
    code,
  };
}

function organizationSnippet(report: SeoReport): FixSnippet {
  const site = readSite(report);
  const brand = brandName(report, site);
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${site.origin}/#organization`,
        name: brand,
        url: `${site.origin}/`,
        logo: `${site.origin}/logo.png`,
        sameAs: ['https://www.linkedin.com/company/your-company'],
      },
      {
        '@type': 'WebSite',
        '@id': `${site.origin}/#website`,
        url: `${site.origin}/`,
        name: brand,
        inLanguage: pageLang(report),
        publisher: { '@id': `${site.origin}/#organization` },
      },
    ],
  };
  return {
    language: 'html',
    where: 'Goes in the head, once per site. Replace the logo path and the sameAs profiles.',
    code: `<script type="application/ld+json">\n${toJsonLd(graph)}\n</script>`,
  };
}

/** Real questions from the page when the scan found any, otherwise placeholders. */
function pageQuestions(report: SeoReport): string[] {
  if (!passed(report, 'question-headings')) return [];
  return checkValue(report, 'question-headings')
    .split(' | ')
    .map((question) => collapse(question))
    .filter((question) => question.endsWith('?'));
}

function faqSnippet(report: SeoReport): FixSnippet {
  const found = pageQuestions(report);
  const questions =
    found.length > 0 ? found.slice(0, 3) : ['What does this page cover?', 'How much does it cost?'];
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: questions.map((question) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Answer in two or three sentences. The same answer has to be readable on the page itself.',
      },
    })),
  };
  return {
    language: 'html',
    where:
      'Goes in the head. Every question and answer here has to match wording a visitor can read on the page.',
    code: `<script type="application/ld+json">\n${toJsonLd(data)}\n</script>`,
  };
}

function sitemapSnippet(report: SeoReport): FixSnippet {
  const site = readSite(report);
  return {
    language: 'text',
    where: 'One line in robots.txt at the site root. The address has to be absolute.',
    code: `Sitemap: ${site.origin}/sitemap.xml`,
  };
}

function llmsTxtSnippet(report: SeoReport): FixSnippet {
  const site = readSite(report);
  const brand = brandName(report, site);
  const title = checkValue(report, 'title') || suggestedTitle(report);
  const summary =
    checkValue(report, 'description') || checkValue(report, 'concise-answer') || pageH1(report);
  const link = (text: string, href: string): string => `[${escapeMarkdown(text)}](<${href}>)`;

  const lines = [
    `# ${escapeMarkdown(brand)}`,
    '',
    `> ${summary ? escapeMarkdown(clip(summary, 200)) : 'One sentence on what this site does and who it is for.'}`,
    '',
    'Add two or three sentences of context here, then list the pages an assistant should read.',
    '',
    '## Key pages',
    '',
    `- ${link(title, site.origin + site.path)}: ${escapeMarkdown(clip(pageH1(report) || title, 120))}`,
    `- ${link('Home', `${site.origin}/`)}: what the site offers`,
  ];

  const questions = pageQuestions(report);
  if (questions.length > 0) {
    lines.push('', '## Questions this page answers', '');
    for (const question of questions.slice(0, 5)) lines.push(`- ${escapeMarkdown(question)}`);
  }

  lines.push(
    '',
    '## Optional',
    '',
    `- ${link('Sitemap', `${site.origin}/sitemap.xml`)}: every indexable URL`
  );

  return {
    language: 'text',
    where: 'Save as llms.txt at the site root, served as text/plain.',
    code: lines.join('\n'),
  };
}

function hreflangSnippet(report: SeoReport): FixSnippet {
  const site = readSite(report);
  const lang = pageLang(report);
  const self = site.origin + site.path;
  const translated = `${site.origin}/es${site.path}`;
  const code = [
    `<link rel="alternate" hreflang="${escapeAttr(lang)}" href="${escapeAttr(self)}">`,
    `<link rel="alternate" hreflang="es" href="${escapeAttr(translated)}">`,
    `<link rel="alternate" hreflang="x-default" href="${escapeAttr(self)}">`,
  ].join('\n');
  return {
    language: 'html',
    where:
      'Goes in the head of every language version, and each version lists all the others plus itself.',
    code,
  };
}

/* ------------------------------------------------------------------ */
/* The map from check id to snippet                                    */
/* ------------------------------------------------------------------ */

const BUILDERS: Record<string, (report: SeoReport) => FixSnippet> = {
  title: titleSnippet,
  'title-single': titleSnippet,
  description: descriptionSnippet,
  canonical: canonicalSnippet,
  'canonical-self': canonicalSnippet,
  viewport: viewportSnippet,
  lang: langSnippet,
  charset: charsetSnippet,
  'og-title': socialSnippet,
  'og-description': socialSnippet,
  'og-image': socialSnippet,
  'og-image-absolute': socialSnippet,
  'og-url': socialSnippet,
  'og-type': socialSnippet,
  'twitter-card': socialSnippet,
  'twitter-title': socialSnippet,
  'twitter-description': socialSnippet,
  'twitter-image': socialSnippet,
  'structured-data': organizationSnippet,
  'schema-core-types': organizationSnippet,
  'answer-schema': faqSnippet,
  sitemap: sitemapSnippet,
  'llms-txt': llmsTxtSnippet,
  hreflang: hreflangSnippet,
};

/** Every check id that has a snippet. */
export const SNIPPET_IDS: string[] = Object.keys(BUILDERS);

/**
 * The markup that fixes this check, or null when pasting something is not the
 * fix. Removing a noindex tag, speeding up a response and writing more words
 * are all real fixes with no snippet.
 */
export function snippetFor(check: SnippetSubject, report: SeoReport): FixSnippet | null {
  const build = BUILDERS[check.id];
  return build ? build(report) : null;
}

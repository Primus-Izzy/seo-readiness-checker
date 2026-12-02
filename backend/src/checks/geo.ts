import type { Cheerio, CheerioAPI } from 'cheerio';
import { isTag, type AnyNode, type Element } from 'domhandler';
import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';
import {
  confirmedAbsent,
  displayWidth,
  hasRelToken,
  metaByName,
  metaByProperty,
} from './context.js';
import { blockedAiCrawlers } from './robotsParser.js';

const ANSWER_SCHEMA_TYPES = new Set(['faqpage', 'qapage', 'howto', 'question', 'answer']);

/**
 * Headings that read like a question but carry no question mark. They are worth
 * naming in the advice, but they are not counted as questions: "Will Smith
 * biography" and "Can openers we tested" both start with a question word and
 * neither one is a question. The trailing `\s+\S+` keeps the starter from
 * matching a bare word or the first syllable of a longer one.
 */
const QUESTION_STARTERS =
  /^(who|whom|whose|what|when|where|why|how|which|can|could|should|would|will|do|does|did|is|are|was|were|has|have)\s+\S+/i;

/**
 * A heading ends in a question mark: ASCII, the fullwidth form Chinese and
 * Japanese use, or the Arabic one. Matching "?" alone missed every CJK question.
 */
function isQuestion(text: string): boolean {
  return /[?\uff1f\u061f]$/.test(text);
}

/** Tags and ARIA roles that mark site chrome rather than page content. */
const CHROME_TAGS = new Set(['header', 'nav', 'footer', 'aside']);
const CHROME_ROLES = new Set(['banner', 'navigation', 'contentinfo', 'complementary', 'search']);

/** Containers whose text belongs to readers, not to the publisher. */
const USER_CONTENT = /(^|[\s_-])(comments?|testimonials?|reviews?|repl(y|ies)|disqus)([\s_-]|$)/i;

const LANDMARKS: { name: string; tag: string; role: string }[] = [
  { name: 'main', tag: 'main', role: 'main' },
  { name: 'article', tag: 'article', role: 'article' },
  { name: 'header', tag: 'header', role: 'banner' },
  { name: 'footer', tag: 'footer', role: 'contentinfo' },
  { name: 'nav', tag: 'nav', role: 'navigation' },
  { name: 'section', tag: 'section', role: 'region' },
];

function tagOf(el: Element): string {
  return (el.tagName || '').toLowerCase();
}

function rolesOf(el: Element): string[] {
  return (el.attribs?.role || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** A header, nav, footer, or aside, by tag or by ARIA role. */
function isChrome(el: Element): boolean {
  if (CHROME_TAGS.has(tagOf(el))) return true;
  return rolesOf(el).some((role) => CHROME_ROLES.has(role));
}

/** A comment thread, testimonial, or review block. */
function isUserContent(el: Element): boolean {
  return USER_CONTENT.test(`${el.attribs?.class || ''} ${el.attribs?.id || ''}`);
}

/**
 * Builds a test for "this node, or one of its ancestors, matches". Every node is
 * classified once and the answer is shared with everything beneath it, so asking
 * about every element on a page stays linear however wide or deep the page is.
 * Walking `$(el).parents()` per element instead, plus cheerio's `.find()` on the
 * content region, held the event loop for over a minute on a 2 MB page with a
 * hundred thousand siblings.
 */
function ancestryTest(matches: (el: Element) => boolean): (node: AnyNode | null) => boolean {
  const memo = new Map<AnyNode, boolean>();
  return (start) => {
    const path: AnyNode[] = [];
    let result = false;
    for (let node = start; node && isTag(node); node = node.parent) {
      const known = memo.get(node);
      if (known !== undefined) {
        result = known;
        break;
      }
      path.push(node);
      if (matches(node)) {
        result = true;
        break;
      }
    }
    for (const node of path) memo.set(node, result);
    return result;
  };
}

/**
 * The region an answer engine reads as the page content: the article if there is
 * one, then the main region, then the whole body. Counting lists, links, and
 * bylines across the whole document instead means every site passes on the
 * strength of its navigation menu and its footer.
 */
function contentScope($: CheerioAPI): Cheerio<Element> {
  const article = $('article').add($('[role]').filter((_, el) => rolesOf(el).includes('article')));
  if (article.length > 0) return article;
  const main = $('main').add($('[role]').filter((_, el) => rolesOf(el).includes('main')));
  if (main.length > 0) return main;
  return $('body');
}

/**
 * Selects elements inside the content region, with chrome and reader content
 * dropped. Selection starts at the document root and each candidate is tested
 * against its ancestors, which is linear in the size of the page.
 */
function contentSelector($: CheerioAPI, scope: Cheerio<Element>): (selector: string) => Element[] {
  const roots = new Set<AnyNode>(scope.toArray());
  const insideScope = ancestryTest((el) => roots.has(el));
  const inChrome = ancestryTest(isChrome);
  const inUserContent = ancestryTest(isUserContent);
  return (selector) =>
    $(selector)
      .toArray()
      .filter(
        (el): el is Element =>
          isTag(el) && insideScope(el.parent) && !inChrome(el) && !inUserContent(el)
      );
}

/** Landmark names present as either a tag or the matching ARIA role. */
function presentLandmarks($: CheerioAPI): string[] {
  const byTag = new Map(LANDMARKS.map((l) => [l.tag, l.name]));
  const byRole = new Map(LANDMARKS.map((l) => [l.role, l.name]));
  const found = new Set<string>();

  $('main, article, header, footer, nav, section, [role]').each((_, el) => {
    const tagName = byTag.get(tagOf(el));
    if (tagName) found.add(tagName);
    for (const role of rolesOf(el)) {
      const roleName = byRole.get(role);
      if (roleName) found.add(roleName);
    }
  });

  return LANDMARKS.filter((l) => found.has(l.name)).map((l) => l.name);
}

/** `https://schema.org/FAQPage` and `faqpage` are the same type to a parser. */
function normalizeSchemaType(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .toLowerCase();
}

type DateGranularity = 'year' | 'month' | 'day';

interface PageDate {
  date: Date;
  granularity: DateGranularity;
}

const ISO_DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const ISO_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

/** Build a local date, rejecting values such as 2024-02-30 that roll over. */
function localDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
    return null;
  return date;
}

/**
 * Read a date-like schema or meta value, returning null when it is unusable.
 *
 * Only ISO 8601 shapes are accepted. `new Date()` turns "Updated: March 2024"
 * into a real timestamp, and the page then gets a publish date it never
 * declared. Date-only values are built in local time on purpose: `new
 * Date('2024-03-15')` is UTC midnight, which reads back as the 14th on any host
 * west of Greenwich.
 */
function parseDate(value: unknown): PageDate | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;

  const dateOnly = ISO_DATE.exec(text);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const date = localDate(Number(year), month ? Number(month) : 1, day ? Number(day) : 1);
    if (!date) return null;
    return { date, granularity: day ? 'day' : month ? 'month' : 'year' };
  }

  const stamp = ISO_DATETIME.exec(text);
  if (!stamp) return null;
  const [, year, month, day, hour, minute, second, offset] = stamp;
  if (!localDate(Number(year), Number(month), Number(day))) return null;

  const date = offset
    ? new Date(text)
    : new Date(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        second ? Number(second) : 0
      );
  return Number.isNaN(date.getTime()) ? null : { date, granularity: 'day' };
}

/** Render a date at the precision it was actually published with, in local time. */
function formatDate({ date, granularity }: PageDate): string {
  const year = String(date.getFullYear());
  if (granularity === 'year') return year;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  if (granularity === 'month') return `${year}-${month}`;
  return `${year}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

const DATED_CLASS =
  /(^|[\s_-])(published|updated|modified|pubdate|entry-date|post-date)([\s_-]|$)/i;

/**
 * `<time>` elements that claim to be the page's own date. An events page listing
 * a 2030 conference carries a `<time datetime>` too, and reading that as the
 * publish date reports a page as fresh on a date it never published.
 */
function timeElementDates($: CheerioAPI): PageDate[] {
  const out: PageDate[] = [];

  $('time[datetime]').each((_, el) => {
    const $el = $(el);
    const itemprop = ($el.attr('itemprop') || '').trim().toLowerCase();
    const declaresDate =
      itemprop === 'datepublished' ||
      itemprop === 'datemodified' ||
      DATED_CLASS.test($el.attr('class') || '') ||
      $el.closest('article header, .entry-header, .post-header, .article-header').length > 0;
    if (!declaresDate) return;

    const parsed = parseDate($el.attr('datetime'));
    if (parsed) out.push(parsed);
  });

  return out;
}

/** External hosts cited from the content region, ignoring paid and reader links. */
function citedHosts(
  $: CheerioAPI,
  contentElements: (selector: string) => Element[],
  pageUrl: URL
): Set<string> {
  const baseHost = pageUrl.hostname.replace(/^www\./i, '').toLowerCase();
  const hosts = new Set<string>();

  for (const el of contentElements('a[href]')) {
    const $el = $(el);
    const rel = ($el.attr('rel') || '').toLowerCase().split(/\s+/);
    if (rel.includes('sponsored') || rel.includes('ugc')) continue;

    const href = ($el.attr('href') || '').trim();
    if (!href || href.startsWith('#')) continue;

    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;

    const host = resolved.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === baseHost || host.endsWith(`.${baseHost}`)) continue;
    hosts.add(host);
  }

  return hosts;
}

/**
 * Checks for Generative Engine Optimization and Answer Engine Optimization:
 * how well the page can be discovered, parsed, trusted, and quoted by AI
 * search engines and assistants.
 */
export function geoChecks(ctx: ScanContext): CheckResult[] {
  const { $, $text, site, schema, headingTexts, pageUrl, wordCount } = ctx;
  const out: CheckResult[] = [];
  const contentElements = contentSelector($text, contentScope($text));

  // llms.txt. A probe that failed says nothing about whether the file exists.
  if (site.llmsTxt.found) {
    out.push({
      id: 'llms-txt',
      status: 'pass',
      message: 'llms.txt is published at the site root',
      value: '/llms.txt',
    });
  } else if (confirmedAbsent(site.llmsTxt.outcome)) {
    out.push({
      id: 'llms-txt',
      status: 'warning',
      message:
        'No /llms.txt found. It is the emerging convention for guiding AI assistants around a site.',
    });
  } else {
    out.push({
      id: 'llms-txt',
      status: 'info',
      message: '/llms.txt could not be read, so whether the site publishes one is unknown',
    });
  }

  // AI crawler access. The pass branch is only reachable from a robots.txt that
  // was actually read: a timeout is not permission.
  const robots = site.robotsTxt;
  if (!robots.found) {
    out.push(
      confirmedAbsent(robots.outcome)
        ? {
            id: 'ai-crawler-access',
            status: 'pass',
            message: 'No robots.txt, so no AI crawler is blocked from this page',
          }
        : {
            id: 'ai-crawler-access',
            status: 'info',
            message: 'robots.txt could not be read, so AI crawler access is unknown',
          }
    );
  } else {
    const blocked = blockedAiCrawlers(robots.text, `${pageUrl.pathname}${pageUrl.search}`);
    if (blocked.length === 0 && robots.truncated) {
      out.push({
        id: 'ai-crawler-access',
        status: 'info',
        message:
          'robots.txt was too large to read in full, so a rule blocking an AI crawler may have been missed',
      });
    } else if (blocked.length === 0) {
      out.push({
        id: 'ai-crawler-access',
        status: 'pass',
        message: 'Every major AI crawler may fetch this page',
      });
    } else if (blocked.length <= 3) {
      out.push({
        id: 'ai-crawler-access',
        status: 'warning',
        message: `${blocked.length} AI crawler(s) are blocked from this page in robots.txt, so those engines cannot cite it`,
        value: blocked.join(', '),
      });
    } else {
      out.push({
        id: 'ai-crawler-access',
        status: 'fail',
        message: `${blocked.length} AI crawlers are blocked from this page in robots.txt, which rules it out of AI answers`,
        value: blocked.join(', '),
      });
    }
  }

  // Answer schema
  const answerTypes = schema.types.filter((t) => ANSWER_SCHEMA_TYPES.has(normalizeSchemaType(t)));
  out.push(
    answerTypes.length > 0
      ? {
          id: 'answer-schema',
          status: 'pass',
          message: `Answer oriented schema found: ${answerTypes.join(', ')}`,
          value: answerTypes.join(', '),
        }
      : {
          id: 'answer-schema',
          status: 'warning',
          message:
            'No FAQPage, QAPage, or HowTo schema, so answer engines have no structured answer to lift',
        }
  );

  // Author and publisher signals. A Person node on its own is not attribution:
  // a profile page is *about* a person without being written by one, so only a
  // node that names an author, creator, or publisher counts.
  const schemaAuthor = schema.nodes.some((n) => !!(n.author || n.creator || n.publisher));
  const metaAuthor = !!metaByName($, 'author').first().attr('content')?.trim();
  const markedUpByline = contentElements('[rel], [itemprop]').some(
    (el) =>
      hasRelToken(el.attribs?.rel, 'author') ||
      (el.attribs?.itemprop || '').trim().toLowerCase() === 'author'
  );

  // A bare class name is a styling hint, not a machine readable signal, so it
  // is reported rather than scored.
  const styledByline = contentElements('[class]').some((el) => {
    const classes = (el.attribs?.class || '').toLowerCase().split(/\s+/);
    return (
      classes.includes('author') || classes.includes('byline') || classes.includes('author-name')
    );
  });

  const signals = [
    schemaAuthor && 'schema author or publisher',
    metaAuthor && 'author meta tag',
    markedUpByline && 'marked up byline',
  ].filter(Boolean) as string[];

  if (signals.length > 0) {
    out.push({
      id: 'author-eeat',
      status: 'pass',
      message: `Attribution signals present: ${signals.join(', ')}`,
      value: signals.join(', '),
    });
  } else if (styledByline) {
    out.push({
      id: 'author-eeat',
      status: 'info',
      message:
        'A byline is styled into the content but nothing marks it up, so engines have to guess the author',
    });
  } else {
    out.push({
      id: 'author-eeat',
      status: 'warning',
      message:
        'No author or publisher attribution found. AI engines prefer sources they can attribute.',
    });
  }

  // Content freshness
  const allDates = [
    ...schema.nodes.flatMap((n) => [n.dateModified, n.datePublished, n.uploadDate]).map(parseDate),
    ...[
      metaByProperty($, 'article:modified_time').first().attr('content'),
      metaByProperty($, 'article:published_time').first().attr('content'),
    ].map(parseDate),
  ]
    .filter((d): d is PageDate => d !== null)
    .concat(timeElementDates($));

  if (allDates.length === 0) {
    out.push({
      id: 'content-freshness',
      status: 'warning',
      message: 'No publish or update date found, so engines cannot tell how current this page is',
    });
  } else {
    const newest = allDates.reduce((a, b) => (b.date.getTime() > a.date.getTime() ? b : a));
    const shown = formatDate(newest);
    const ageMs = Date.now() - newest.date.getTime();
    const ageDays = Math.max(0, Math.floor(ageMs / 86_400_000));

    if (ageMs < -86_400_000) {
      out.push({
        id: 'content-freshness',
        status: 'info',
        message: `The newest date on the page is ${shown}, which is in the future, so it is not a publish date`,
        value: shown,
      });
    } else if (newest.granularity !== 'day') {
      out.push({
        id: 'content-freshness',
        status: 'warning',
        message: `The only date given is ${shown}, precise to the ${newest.granularity}. Publish a full date so engines can rank it against fresher answers.`,
        value: shown,
      });
    } else if (ageDays > 365) {
      out.push({
        id: 'content-freshness',
        status: 'warning',
        message: `Content was last dated ${shown}, over ${Math.floor(ageDays / 365)} year(s) ago`,
        value: shown,
      });
    } else {
      out.push({
        id: 'content-freshness',
        status: 'pass',
        message:
          ageDays === 0 ? `Dated ${shown}, today` : `Last dated ${shown}, ${ageDays} days ago`,
        value: shown,
      });
    }
  }

  // Direct answer opening: the first substantial paragraph of the main content.
  // Chrome, navigation, and footers are excluded, and a paragraph that follows
  // the H1 wins, since that is where an answer engine looks for the summary.
  // Document order is measured once over the h1 and p elements together, so a
  // cookie notice above the H1 loses to the real opening line below it.
  const order = new Map<Element, number>();
  let firstH1Position = -1;
  $text('h1, p').each((position, el) => {
    order.set(el, position);
    if (firstH1Position === -1 && tagOf(el) === 'h1') firstH1Position = position;
  });

  const candidates = contentElements('p')
    .map((el) => ({
      text: $text(el).text().replace(/\s+/g, ' ').trim(),
      afterH1: firstH1Position >= 0 && (order.get(el) ?? -1) > firstH1Position,
    }))
    .filter((c) => c.text.length > 20);

  const firstParagraph = (candidates.find((c) => c.afterH1) ?? candidates[0])?.text;

  if (!firstParagraph) {
    out.push({
      id: 'concise-answer',
      status: wordCount < 50 ? 'info' : 'warning',
      message: 'No opening paragraph found to serve as a direct answer',
    });
  } else if (displayWidth(firstParagraph) >= 40 && displayWidth(firstParagraph) <= 320) {
    out.push({
      id: 'concise-answer',
      status: 'pass',
      message: `Opens with a ${firstParagraph.length} character paragraph that an engine can quote directly`,
      value: firstParagraph.slice(0, 200),
    });
  } else {
    // Judged by display width, like titles, so a CJK paragraph is not
    // measured as half the length it reads at.
    out.push({
      id: 'concise-answer',
      status: 'warning',
      message: `The opening paragraph is ${firstParagraph.length} characters. A 40 to 320 character summary is easier to extract.`,
      value: firstParagraph.slice(0, 200),
    });
  }

  // Question style headings. Only a question mark makes a heading a question:
  // "Why Choose Us" and "Will Smith biography" are not questions, and listing
  // them as such tells the user to stop work they have not started.
  const trimmedHeadings = headingTexts.map((t) => t.trim()).filter(Boolean);
  const questions = trimmedHeadings.filter(isQuestion);
  const nearMisses = trimmedHeadings.filter((t) => !isQuestion(t) && QUESTION_STARTERS.test(t));

  if (trimmedHeadings.length === 0) {
    out.push({ id: 'question-headings', status: 'info', message: 'No headings to evaluate' });
  } else if (questions.length > 0) {
    out.push({
      id: 'question-headings',
      status: 'pass',
      message: `${questions.length} heading(s) are phrased as questions`,
      value: questions.slice(0, 3).join(' | '),
    });
  } else if (nearMisses.length > 0) {
    out.push({
      id: 'question-headings',
      status: 'warning',
      message: `${nearMisses.length} heading(s) open with a question word but do not ask a question. Rewrite them as the question a reader would type.`,
      value: nearMisses.slice(0, 3).join(' | '),
    });
  } else {
    out.push({
      id: 'question-headings',
      status: 'warning',
      message:
        'No headings are phrased as questions, so the page matches fewer conversational queries',
    });
  }

  // Semantic structure, counting ARIA roles as well as tags: a page built on
  // role="main" and role="banner" is labelled correctly and should not be told
  // that parsers cannot find its content.
  const landmarks = presentLandmarks($);
  if (landmarks.includes('main') || landmarks.includes('article')) {
    out.push({
      id: 'semantic-structure',
      status: 'pass',
      message: `Semantic landmarks present: ${landmarks.join(', ')}`,
      value: landmarks.join(', '),
    });
  } else if (landmarks.length > 0) {
    out.push({
      id: 'semantic-structure',
      status: 'warning',
      message: `No main or article landmark. Found only: ${landmarks.join(', ')}`,
      value: landmarks.join(', '),
    });
  } else {
    out.push({
      id: 'semantic-structure',
      status: 'fail',
      message: 'No semantic landmarks, so parsers cannot separate content from navigation',
    });
  }

  // Extractable blocks, counted inside the content only. Every site has a
  // navigation list and a footer list, so counting the whole document passes
  // every page and measures nothing.
  const inList = ancestryTest((el) => el.tagName === 'ul' || el.tagName === 'ol');
  const lists = contentElements('ul, ol').filter((el) => !inList(el.parent)).length;
  const tables = contentElements('table').length;
  const total = lists + tables;

  if (total >= 2) {
    out.push({
      id: 'extractable-blocks',
      status: 'pass',
      message: `${lists} list(s) and ${tables} table(s) in the content give engines structured text to quote`,
      value: total,
    });
  } else if (total === 1) {
    out.push({
      id: 'extractable-blocks',
      status: 'warning',
      message: 'Only one list or table in the page content',
      value: total,
    });
  } else {
    out.push({
      id: 'extractable-blocks',
      status: 'warning',
      message:
        'No lists or tables in the content. Structured blocks are quoted far more often than prose.',
    });
  }

  // Outbound citations from the content, so a footer link farm does not read as
  // sourcing. Paid and reader-submitted links are excluded for the same reason.
  const hosts = citedHosts($text, contentElements, pageUrl);
  if (hosts.size >= 2) {
    out.push({
      id: 'citations',
      status: 'pass',
      message: `The content links out to ${hosts.size} external domains, which reads as sourced writing`,
      value: hosts.size,
    });
  } else if (hosts.size === 1) {
    out.push({
      id: 'citations',
      status: 'warning',
      message: 'The content cites only one external domain',
      value: 1,
    });
  } else {
    out.push({
      id: 'citations',
      status: 'warning',
      message:
        'No outbound links in the content. Citing sources builds the trust signals answer engines look for.',
    });
  }

  return out;
}

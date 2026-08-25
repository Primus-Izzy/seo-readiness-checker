import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';
import { blockedAiCrawlers } from './robotsParser.js';

const ANSWER_SCHEMA_TYPES = ['FAQPage', 'QAPage', 'HowTo', 'Question', 'Answer'];

const QUESTION_STARTERS =
  /^(who|what|when|where|why|how|which|can|do|does|did|is|are|was|were|should|could|would|will|has|have)\b/i;

/** Read a date-like schema or meta value, returning null when it is unusable. */
function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Checks for Generative Engine Optimization and Answer Engine Optimization:
 * how well the page can be discovered, parsed, trusted, and quoted by AI
 * search engines and assistants.
 */
export function geoChecks(ctx: ScanContext): CheckResult[] {
  const { $, $text, site, schema, headingTexts, links, wordCount } = ctx;
  const out: CheckResult[] = [];

  // llms.txt
  out.push(
    site.llmsTxt.found
      ? { id: 'llms-txt', status: 'pass', message: 'llms.txt is published at the site root', value: '/llms.txt' }
      : {
          id: 'llms-txt',
          status: 'warning',
          message: 'No /llms.txt found. It is the emerging convention for guiding AI assistants around a site.',
        }
  );

  // AI crawler access
  if (!site.robotsTxt.found) {
    out.push({
      id: 'ai-crawler-access',
      status: 'pass',
      message: 'No robots.txt, so no AI crawler is blocked from the site',
    });
  } else {
    const blocked = blockedAiCrawlers(site.robotsTxt.text);
    if (blocked.length === 0) {
      out.push({ id: 'ai-crawler-access', status: 'pass', message: 'All major AI crawlers are allowed' });
    } else if (blocked.length <= 3) {
      out.push({
        id: 'ai-crawler-access',
        status: 'warning',
        message: `${blocked.length} AI crawler(s) blocked in robots.txt, so those engines cannot cite this page`,
        value: blocked.join(', '),
      });
    } else {
      out.push({
        id: 'ai-crawler-access',
        status: 'fail',
        message: `${blocked.length} AI crawlers are blocked in robots.txt, which rules this site out of AI answers`,
        value: blocked.join(', '),
      });
    }
  }

  // Answer schema
  const answerTypes = schema.types.filter((t) => ANSWER_SCHEMA_TYPES.includes(t));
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
          message: 'No FAQPage, QAPage, or HowTo schema, so answer engines have no structured answer to lift',
        }
  );

  // Author and publisher signals
  const schemaAuthor = schema.nodes.some((n) => n.author || n.publisher || n['@type'] === 'Person');
  const metaAuthor = !!$('meta[name="author"]').attr('content')?.trim();
  const visibleByline = $('[rel="author"], [itemprop="author"], .author, .byline').length > 0;
  const signals = [
    schemaAuthor && 'schema author or publisher',
    metaAuthor && 'author meta tag',
    visibleByline && 'visible byline',
  ].filter(Boolean) as string[];

  out.push(
    signals.length > 0
      ? {
          id: 'author-eeat',
          status: 'pass',
          message: `Attribution signals present: ${signals.join(', ')}`,
          value: signals.join(', '),
        }
      : {
          id: 'author-eeat',
          status: 'warning',
          message: 'No author or publisher attribution found. AI engines prefer sources they can attribute.',
        }
  );

  // Content freshness
  const schemaDates = schema.nodes
    .flatMap((n) => [n.dateModified, n.datePublished, n.uploadDate])
    .map(parseDate)
    .filter((d): d is Date => d !== null);
  const metaDates = [
    $('meta[property="article:modified_time"]').attr('content'),
    $('meta[property="article:published_time"]').attr('content'),
    $('time[datetime]').first().attr('datetime'),
  ]
    .map(parseDate)
    .filter((d): d is Date => d !== null);

  const allDates = [...schemaDates, ...metaDates];
  if (allDates.length === 0) {
    out.push({
      id: 'content-freshness',
      status: 'warning',
      message: 'No publish or update date found, so engines cannot tell how current this page is',
    });
  } else {
    const newest = new Date(Math.max(...allDates.map((d) => d.getTime())));
    const ageDays = Math.floor((Date.now() - newest.getTime()) / 86_400_000);
    const iso = newest.toISOString().slice(0, 10);
    if (ageDays < 0) {
      out.push({ id: 'content-freshness', status: 'pass', message: `Page date is set to ${iso}`, value: iso });
    } else if (ageDays <= 365) {
      out.push({
        id: 'content-freshness',
        status: 'pass',
        message: `Last dated ${iso}, ${ageDays} days ago`,
        value: iso,
      });
    } else {
      out.push({
        id: 'content-freshness',
        status: 'warning',
        message: `Content was last dated ${iso}, over ${Math.floor(ageDays / 365)} year(s) ago`,
        value: iso,
      });
    }
  }

  // Direct answer opening: the first substantial paragraph of the main content.
  // Chrome, navigation, and footers are excluded, and a paragraph that follows
  // the H1 wins, since that is where an answer engine looks for the summary.
  const $answer = $text('article').length ? $text('article') : $text('main').length ? $text('main') : $text('body');
  const candidates = $answer
    .find('p')
    .filter((_, el) => $text(el).closest('header, nav, footer, aside').length === 0)
    .map((_, el) => ({
      text: $text(el).text().replace(/\s+/g, ' ').trim(),
      afterH1: $text(el).prevAll('h1').length > 0 || $text(el).parents().find('h1').length > 0,
    }))
    .get()
    .filter((c) => c.text.length > 20);

  const firstParagraph = (candidates.find((c) => c.afterH1) ?? candidates[0])?.text;

  if (!firstParagraph) {
    out.push({
      id: 'concise-answer',
      status: wordCount < 50 ? 'info' : 'warning',
      message: 'No opening paragraph found to serve as a direct answer',
    });
  } else if (firstParagraph.length >= 40 && firstParagraph.length <= 320) {
    out.push({
      id: 'concise-answer',
      status: 'pass',
      message: `Opens with a ${firstParagraph.length} character paragraph that an engine can quote directly`,
      value: firstParagraph.slice(0, 200),
    });
  } else {
    out.push({
      id: 'concise-answer',
      status: 'warning',
      message: `The opening paragraph is ${firstParagraph.length} characters. A 40 to 320 character summary is easier to extract.`,
      value: firstParagraph.slice(0, 200),
    });
  }

  // Question style headings
  const questions = headingTexts.filter((t) => t.endsWith('?') || QUESTION_STARTERS.test(t));
  if (headingTexts.length === 0) {
    out.push({ id: 'question-headings', status: 'info', message: 'No headings to evaluate' });
  } else if (questions.length > 0) {
    out.push({
      id: 'question-headings',
      status: 'pass',
      message: `${questions.length} heading(s) are phrased as questions`,
      value: questions.slice(0, 3).join(' | '),
    });
  } else {
    out.push({
      id: 'question-headings',
      status: 'warning',
      message: 'No headings are phrased as questions, so the page matches fewer conversational queries',
    });
  }

  // Semantic structure
  const landmarks = ['main', 'article', 'header', 'footer', 'nav', 'section'].filter((tag) => $(tag).length > 0);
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

  // Extractable blocks
  const lists = $('ul, ol').length;
  const tables = $('table').length;
  const total = lists + tables;
  if (total >= 2) {
    out.push({
      id: 'extractable-blocks',
      status: 'pass',
      message: `${lists} list(s) and ${tables} table(s) give engines structured content to quote`,
      value: total,
    });
  } else if (total === 1) {
    out.push({ id: 'extractable-blocks', status: 'warning', message: 'Only one list or table on the page', value: total });
  } else {
    out.push({
      id: 'extractable-blocks',
      status: 'warning',
      message: 'No lists or tables. Structured blocks are quoted far more often than prose.',
    });
  }

  // Outbound citations
  const distinctHosts = links.externalHosts.size;
  if (distinctHosts >= 2) {
    out.push({
      id: 'citations',
      status: 'pass',
      message: `Links out to ${distinctHosts} external domains, which reads as sourced content`,
      value: distinctHosts,
    });
  } else if (distinctHosts === 1) {
    out.push({ id: 'citations', status: 'warning', message: 'Only one external domain is cited', value: 1 });
  } else {
    out.push({
      id: 'citations',
      status: 'warning',
      message: 'No outbound links. Citing sources builds the trust signals answer engines look for.',
    });
  }

  return out;
}

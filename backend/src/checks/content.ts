import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
type HeadingTag = (typeof HEADING_TAGS)[number];

function isHeadingTag(tag: string): tag is HeadingTag {
  return (HEADING_TAGS as readonly string[]).includes(tag);
}

/** "1 word" rather than "1 words", which is what a user notices first. */
function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Percentages under 10 are rounded to one decimal so the number in the message
 * matches the verdict. Rounding 9.6 up to 10 used to print "Text is 10% of the
 * HTML payload" next to a warning that fires below 10.
 */
function formatPercent(pct: number): string {
  if (pct <= 0) return '0%';
  if (pct < 1) return 'under 1%';
  if (pct < 10) return `${Math.round(pct * 10) / 10}%`;
  return `${Math.round(pct)}%`;
}

export function contentChecks(ctx: ScanContext): CheckResult[] {
  const { $text, wordCount, bodyText, htmlBytes, links } = ctx;
  const out: CheckResult[] = [];

  // Headings are read from $text, which has script, style, noscript, template
  // and svg removed. Markup inside a <template> is never rendered, so counting
  // it told client-rendered sites to remove a duplicate H1 that no browser
  // shows. Counting here also keeps the H1 verdict and the heading summary
  // describing the same set of elements.
  const counts: Record<HeadingTag, number> = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  $text(HEADING_TAGS.join(', ')).each((_, el) => {
    const tag = ((el as { tagName?: string }).tagName || '').toLowerCase();
    if (isHeadingTag(tag)) counts[tag]++;
  });

  // H1
  const h1s = $text('h1');
  if (counts.h1 === 0) {
    out.push({ id: 'h1', status: 'fail', message: 'No H1 heading found' });
  } else if (counts.h1 > 1) {
    out.push({
      id: 'h1',
      status: 'warning',
      message: `${counts.h1} H1 headings found. One main heading states the page topic most clearly.`,
      value: counts.h1,
    });
  } else {
    // An H1 holding only a logo is the case this check exists to catch, so the
    // text has to be inspected, not just the element counted. An aria-label or
    // an image alt still names the page, so either one counts as the heading.
    const only = h1s.first();
    const text = only.text().replace(/\s+/g, ' ').trim();
    const label = (only.attr('aria-label') || '').replace(/\s+/g, ' ').trim();
    // This branch has exactly one H1, so selecting from the root finds the same
    // images as only.find() without cheerio's quadratic walk over the H1's
    // children, whose number the scanned page controls.
    const alt = $text('h1 img[alt]')
      .toArray()
      .map((img) => ($text(img).attr('alt') || '').replace(/\s+/g, ' ').trim())
      .find((value) => value.length > 0);

    if (text) {
      out.push({ id: 'h1', status: 'pass', message: 'Exactly one H1 heading', value: text });
    } else if (label) {
      out.push({
        id: 'h1',
        status: 'pass',
        message: 'One H1, named by its aria-label rather than by visible text',
        value: label,
      });
    } else if (alt) {
      out.push({
        id: 'h1',
        status: 'pass',
        message: 'One H1, named by the alt text of the image inside it',
        value: alt,
      });
    } else {
      out.push({
        id: 'h1',
        status: 'fail',
        message: 'The only H1 has no text, so the page never states its topic in words',
        value: '(empty)',
      });
    }
  }

  // Heading structure
  const summary = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([tag, n]) => `${tag.toUpperCase()}: ${n}`)
    .join(', ');
  const subheadings = counts.h2 + counts.h3 + counts.h4 + counts.h5 + counts.h6;

  if (counts.h1 > 0 && counts.h2 > 0) {
    out.push({
      id: 'heading-structure',
      status: 'pass',
      message: 'Content is divided into sections',
      value: summary,
    });
  } else if (counts.h1 > 0) {
    out.push({
      id: 'heading-structure',
      status: 'warning',
      message: 'No H2 subheadings, so the page reads as one undivided block',
      value: summary,
    });
  } else if (subheadings > 0) {
    out.push({
      id: 'heading-structure',
      status: 'fail',
      message:
        'Subheadings start below H1, so nothing tells a crawler what the page as a whole covers',
      value: summary,
    });
  } else {
    out.push({
      id: 'heading-structure',
      status: 'fail',
      message: 'No headings at all on the page',
      value: 'none',
    });
  }

  // Word count
  if (wordCount >= 300) {
    out.push({
      id: 'word-count',
      status: 'pass',
      message: `${plural(wordCount, 'word')} of visible content`,
      value: wordCount,
    });
  } else if (wordCount >= 50) {
    out.push({
      id: 'word-count',
      status: 'warning',
      message: `Only ${plural(wordCount, 'word')} of visible content. Thin pages struggle to rank.`,
      value: wordCount,
    });
  } else if (wordCount > 0) {
    out.push({
      id: 'word-count',
      status: 'fail',
      message: `Almost no visible text (${plural(wordCount, 'word')}). If the content is rendered by JavaScript, crawlers may miss it.`,
      value: wordCount,
    });
  } else {
    out.push({
      id: 'word-count',
      status: 'fail',
      message:
        'No visible text at all. If the content is rendered by JavaScript, crawlers see an empty page.',
      value: 0,
    });
  }

  // Text to HTML ratio
  const textBytes = Buffer.byteLength(bodyText, 'utf8');
  if (htmlBytes <= 0) {
    out.push({ id: 'text-ratio', status: 'info', message: 'The response had no HTML to measure' });
  } else if (textBytes === 0) {
    out.push({
      id: 'text-ratio',
      status: 'fail',
      message: 'The page carries no visible text, so the whole payload is markup',
      value: '0%',
    });
  } else {
    // Compared before rounding, so a page at 2.6% fails rather than being
    // rounded up to the 3% warning boundary.
    const pct = (textBytes / htmlBytes) * 100;
    const shown = formatPercent(pct);
    if (pct >= 10) {
      out.push({
        id: 'text-ratio',
        status: 'pass',
        message: `Text is ${shown} of the HTML payload`,
        value: shown,
      });
    } else if (pct >= 3) {
      out.push({
        id: 'text-ratio',
        status: 'warning',
        message: `Text is only ${shown} of the HTML payload`,
        value: shown,
      });
    } else {
      out.push({
        id: 'text-ratio',
        status: 'fail',
        message: `Text is ${shown} of the HTML payload, so markup heavily outweighs content`,
        value: shown,
      });
    }
  }

  // Internal links
  if (links.internal >= 3) {
    out.push({
      id: 'internal-links',
      status: 'pass',
      message: `${plural(links.internal, 'internal link')} and ${plural(links.external, 'external link')}`,
      value: links.internal,
    });
  } else if (links.internal > 0) {
    out.push({
      id: 'internal-links',
      status: 'warning',
      message: `Only ${plural(links.internal, 'internal link')}. More internal links help crawlers reach the rest of the site.`,
      value: links.internal,
    });
  } else if (links.external > 0) {
    out.push({
      id: 'internal-links',
      status: 'fail',
      message: `${plural(links.external, 'external link')} and no internal ones, so a crawler leaves the site from here`,
      value: 0,
    });
  } else {
    out.push({
      id: 'internal-links',
      status: 'fail',
      message: 'No links found at all, so this page is a dead end for crawlers',
      value: 0,
    });
  }

  // Anchor quality. links.empty covers anchors with no readable text, no
  // aria-label and no image alt, which includes anchors holding only spaces.
  const problems = links.empty + links.generic;
  const totalLinks = links.internal + links.external;
  // Only the counts that are actually above zero are named, so a page with two
  // vague labels no longer reads "0 empty and 2 generic link labels found".
  const detail = [
    links.empty > 0 ? `${links.empty} with no readable text` : '',
    links.generic > 0 ? `${links.generic} with vague wording` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const anchorMessage = `${plural(totalLinks, 'link')} checked: ${detail}.`;

  if (totalLinks === 0) {
    out.push({ id: 'anchor-quality', status: 'info', message: 'No links to evaluate' });
  } else if (problems === 0) {
    out.push({
      id: 'anchor-quality',
      status: 'pass',
      message:
        totalLinks === 1
          ? 'The only link carries descriptive text'
          : `All ${totalLinks} links carry descriptive text`,
      value: 0,
    });
  } else if (problems <= 3 || problems / totalLinks <= 0.25) {
    // A handful of weak anchors among many is a warning. The old rule failed
    // any page with four problems, so 4 vague links out of 200 scored the same
    // as 4 out of 4.
    out.push({
      id: 'anchor-quality',
      status: 'warning',
      message: anchorMessage,
      value: problems,
    });
  } else {
    out.push({
      id: 'anchor-quality',
      status: 'fail',
      message: anchorMessage,
      value: problems,
    });
  }

  return out;
}

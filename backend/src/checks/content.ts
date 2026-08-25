import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

export function contentChecks(ctx: ScanContext): CheckResult[] {
  const { $, headingCounts, wordCount, bodyText, htmlBytes, links } = ctx;
  const out: CheckResult[] = [];

  // H1
  const h1s = $('h1');
  if (h1s.length === 0) {
    out.push({ id: 'h1', status: 'fail', message: 'No H1 heading found' });
  } else if (h1s.length > 1) {
    out.push({
      id: 'h1',
      status: 'warning',
      message: `${h1s.length} H1 headings found. One main heading states the page topic most clearly.`,
      value: h1s.length,
    });
  } else {
    out.push({
      id: 'h1',
      status: 'pass',
      message: 'Exactly one H1 heading',
      value: h1s.first().text().replace(/\s+/g, ' ').trim(),
    });
  }

  // Heading structure
  const summary = Object.entries(headingCounts)
    .filter(([, n]) => n > 0)
    .map(([tag, n]) => `${tag.toUpperCase()}: ${n}`)
    .join(', ');
  if (headingCounts.h1 > 0 && headingCounts.h2 > 0) {
    out.push({ id: 'heading-structure', status: 'pass', message: 'Content is divided into sections', value: summary });
  } else if (headingCounts.h1 > 0) {
    out.push({
      id: 'heading-structure',
      status: 'warning',
      message: 'No H2 subheadings, so the page reads as one undivided block',
      value: summary || 'H1 only',
    });
  } else {
    out.push({ id: 'heading-structure', status: 'fail', message: 'No usable heading hierarchy', value: summary || 'none' });
  }

  // Word count
  if (wordCount >= 300) {
    out.push({ id: 'word-count', status: 'pass', message: `${wordCount} words of visible content`, value: wordCount });
  } else if (wordCount >= 50) {
    out.push({
      id: 'word-count',
      status: 'warning',
      message: `Only ${wordCount} words of visible content. Thin pages struggle to rank.`,
      value: wordCount,
    });
  } else {
    out.push({
      id: 'word-count',
      status: 'fail',
      message: `Almost no visible text (${wordCount} words). If the content is rendered by JavaScript, crawlers may miss it.`,
      value: wordCount,
    });
  }

  // Text to HTML ratio
  const textBytes = Buffer.byteLength(bodyText, 'utf8');
  const ratio = htmlBytes > 0 ? Math.round((textBytes / htmlBytes) * 100) : 0;
  if (ratio >= 10) {
    out.push({ id: 'text-ratio', status: 'pass', message: `Text is ${ratio}% of the HTML payload`, value: `${ratio}%` });
  } else if (ratio >= 3) {
    out.push({
      id: 'text-ratio',
      status: 'warning',
      message: `Text is only ${ratio}% of the HTML payload`,
      value: `${ratio}%`,
    });
  } else {
    out.push({
      id: 'text-ratio',
      status: 'fail',
      message: `Text is ${ratio}% of the HTML payload, so markup heavily outweighs content`,
      value: `${ratio}%`,
    });
  }

  // Internal links
  if (links.internal >= 3) {
    out.push({
      id: 'internal-links',
      status: 'pass',
      message: `${links.internal} internal links and ${links.external} external links`,
      value: links.internal,
    });
  } else if (links.internal > 0) {
    out.push({
      id: 'internal-links',
      status: 'warning',
      message: `Only ${links.internal} internal link(s). More internal links help crawlers reach the rest of the site.`,
      value: links.internal,
    });
  } else {
    out.push({
      id: 'internal-links',
      status: 'fail',
      message: 'No internal links found, so this page is a dead end for crawlers',
      value: 0,
    });
  }

  // Anchor quality
  const problems = links.empty + links.generic;
  if (links.internal + links.external === 0) {
    out.push({ id: 'anchor-quality', status: 'info', message: 'No links to evaluate' });
  } else if (problems === 0) {
    out.push({ id: 'anchor-quality', status: 'pass', message: 'All link text is descriptive' });
  } else if (problems <= 3) {
    out.push({
      id: 'anchor-quality',
      status: 'warning',
      message: `${links.empty} empty and ${links.generic} generic link labels found`,
      value: problems,
    });
  } else {
    out.push({
      id: 'anchor-quality',
      status: 'fail',
      message: `${links.empty} empty and ${links.generic} generic link labels found`,
      value: problems,
    });
  }

  return out;
}

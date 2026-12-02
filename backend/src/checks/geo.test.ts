import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzePage } from '../services/seoScanner.js';
import type { SiteResources } from './context.js';
import type { CheckStatus, SeoCheck, SeoReport } from '../types/seo.js';

/** robots.txt, llms.txt, and the sitemap were all read successfully. */
const READ_SITE: SiteResources = {
  robotsTxt: { found: true, text: 'User-agent: *\nAllow: /', outcome: 'found' },
  sitemap: {
    found: true,
    url: 'https://example.com/sitemap.xml',
    source: 'default',
    outcome: 'found',
  },
  faviconFallback: true,
  llmsTxt: { found: true, outcome: 'found' },
};

function siteWith(overrides: Partial<SiteResources>): SiteResources {
  return { ...READ_SITE, ...overrides };
}

function build(html: string, site: SiteResources = READ_SITE): SeoReport {
  return analyzePage({
    html,
    finalUrl: 'https://example.com/page',
    headers: { 'content-type': 'text/html; charset=utf-8' },
    statusCode: 200,
    redirectChain: ['https://example.com/page'],
    loadTimeMs: 200,
    site,
  });
}

function checkOf(report: SeoReport, id: string): SeoCheck {
  const check = report.checks.find((c) => c.id === id);
  assert.ok(check, `expected a check with id "${id}"`);
  return check;
}

function statusOf(report: SeoReport, id: string): CheckStatus {
  return checkOf(report, id).status;
}

/** An ISO date offset from today, so the freshness tests do not expire. */
function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

function page(body: string, head = ''): string {
  return `<!doctype html><html lang="en"><head><title>Test page</title>${head}</head><body>${body}</body></html>`;
}

function schemaBlock(json: string): string {
  return `<script type="application/ld+json">${json}</script>`;
}

describe('GEO: site file probes report unknown as unknown', () => {
  test('an llms.txt probe that failed is not reported as a missing file', () => {
    const report = build(
      page('<main><p>Body</p></main>'),
      siteWith({ llmsTxt: { found: false, outcome: 'unavailable' } })
    );
    const check = checkOf(report, 'llms-txt');
    assert.equal(check.status, 'info');
    assert.match(check.message, /could not be read/);
  });

  test('a 404 on llms.txt is still a warning', () => {
    const report = build(
      page('<main><p>Body</p></main>'),
      siteWith({ llmsTxt: { found: false, outcome: 'absent' } })
    );
    assert.equal(statusOf(report, 'llms-txt'), 'warning');
  });

  test('an unreadable robots.txt never reports AI crawlers as allowed', () => {
    const report = build(
      page('<main><p>Body</p></main>'),
      siteWith({ robotsTxt: { found: false, text: '', outcome: 'unavailable' } })
    );
    const check = checkOf(report, 'ai-crawler-access');
    assert.equal(check.status, 'info');
    assert.match(check.message, /could not be read/);
    assert.doesNotMatch(check.message, /allow/i);
  });

  test('a robots.txt confirmed absent means nothing is blocked', () => {
    const report = build(
      page('<main><p>Body</p></main>'),
      siteWith({ robotsTxt: { found: false, text: '', outcome: 'absent' } })
    );
    assert.equal(statusOf(report, 'ai-crawler-access'), 'pass');
  });

  test('a robots.txt that hit the byte cap does not claim every crawler is allowed', () => {
    const report = build(
      page('<main><p>Body</p></main>'),
      siteWith({
        robotsTxt: {
          found: true,
          text: 'User-agent: *\nAllow: /',
          outcome: 'found',
          truncated: true,
        },
      })
    );
    const check = checkOf(report, 'ai-crawler-access');
    assert.equal(check.status, 'info');
    assert.match(check.message, /too large/);
  });

  test('a robots.txt that was read and blocks nothing passes', () => {
    assert.equal(statusOf(build(page('<main><p>Body</p></main>')), 'ai-crawler-access'), 'pass');
  });

  test('two blocked AI crawlers are named in a warning', () => {
    const report = build(
      page('<main><p>Body</p></main>'),
      siteWith({
        robotsTxt: {
          found: true,
          outcome: 'found',
          text: 'User-agent: Claude-User\nDisallow: /\n\nUser-agent: Perplexity-User\nDisallow: /',
        },
      })
    );
    const check = checkOf(report, 'ai-crawler-access');
    assert.equal(check.status, 'warning');
    assert.match(String(check.value), /Claude-User/);
    assert.match(String(check.value), /Perplexity-User/);
  });
});

describe('GEO: the direct answer opening respects document order', () => {
  test('a cookie notice above the H1 loses to the paragraph below it', () => {
    const html = page(
      [
        '<main>',
        '<p>We use cookies to improve your experience on this site. Accept to continue.</p>',
        '<h1>What is a canonical tag?</h1>',
        '<p>A canonical tag names the preferred URL for a page, so duplicates consolidate onto one address.</p>',
        '</main>',
      ].join('')
    );
    const check = checkOf(build(html), 'concise-answer');
    assert.equal(check.status, 'pass');
    assert.ok(String(check.value).startsWith('A canonical tag'), `quoted: ${check.value}`);
  });

  test('with no H1 the first content paragraph is quoted', () => {
    const html = page(
      [
        '<main>',
        '<p>A sitemap lists the URLs you want crawled, which is how a new page gets found quickly.</p>',
        '<p>Second paragraph, which should not be the one that is quoted back.</p>',
        '</main>',
      ].join('')
    );
    const check = checkOf(build(html), 'concise-answer');
    assert.ok(String(check.value).startsWith('A sitemap lists'), `quoted: ${check.value}`);
  });

  test('a banner region after the H1 is not the answer', () => {
    const html = page(
      [
        '<main>',
        '<h1>How do I reset my password?</h1>',
        '<div role="banner"><p>Subscribe to our newsletter for weekly updates and special offers.</p></div>',
        '<p>Open settings, choose security, then choose reset password and follow the emailed link.</p>',
        '</main>',
      ].join('')
    );
    const check = checkOf(build(html), 'concise-answer');
    assert.ok(String(check.value).startsWith('Open settings'), `quoted: ${check.value}`);
  });
});

describe('GEO: author attribution is scoped to the content', () => {
  const body =
    '<h1>A guide</h1><p>Body copy that is long enough to serve as the opening answer here.</p>';

  test('a byline in a comment thread is not attribution', () => {
    const html = page(
      `<main><article>${body}<section class="comments"><div class="comment"><span class="author">A Visitor</span><p>Nice post</p></div></section></article></main>`
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'warning');
  });

  test('a byline in a testimonial carousel is not attribution', () => {
    const html = page(
      `<main><article>${body}<div class="testimonials"><span class="byline">A Happy Customer</span></div></article></main>`
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'warning');
  });

  test('a byline in the page header is not the article author', () => {
    const html = page(
      `<header><span class="byline">By the Editors</span></header><main>${body}</main>`
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'warning');
  });

  test('a bare author class inside the article is reported, not scored as a pass', () => {
    const html = page(
      `<main><article><span class="author">Jane Doe</span>${body}</article></main>`
    );
    const check = checkOf(build(html), 'author-eeat');
    assert.equal(check.status, 'info');
    assert.match(check.message, /nothing marks it up/);
  });

  test('a marked up byline inside the article passes', () => {
    const html = page(
      `<main><article><span itemprop="author">Jane Doe</span>${body}</article></main>`
    );
    const check = checkOf(build(html), 'author-eeat');
    assert.equal(check.status, 'pass');
    assert.match(String(check.value), /marked up byline/);
  });

  test('a rel=author link inside the article passes', () => {
    const html = page(
      `<main><article><a rel="author me" href="/jane">Jane Doe</a>${body}</article></main>`
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'pass');
  });

  test('a schema Person the page is about is not an author', () => {
    const html = page(
      `<main><article>${body}</article></main>`,
      schemaBlock('{"@type":"ProfilePage","about":{"@type":"Person","name":"Jane Doe"}}')
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'warning');
  });

  test('a schema author still passes', () => {
    const html = page(
      `<main><article>${body}</article></main>`,
      schemaBlock('{"@type":"Article","author":{"@type":"Person","name":"Jane Doe"}}')
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'pass');
  });
});

describe('GEO: dates are parsed and reported honestly', () => {
  const body =
    '<main><article><h1>Guide</h1><p>Body copy that is long enough to be the opening answer.</p></article></main>';

  test('a prose date is not accepted as a publish date', () => {
    const html = page(
      body,
      schemaBlock(`{"@type":"Article","dateModified":"March ${new Date().getFullYear()}"}`)
    );
    const check = checkOf(build(html), 'content-freshness');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /No publish or update date found/);
  });

  test('a year only date is reported at year precision and does not pass', () => {
    const year = String(new Date().getFullYear());
    const html = page(body, schemaBlock(`{"@type":"Article","datePublished":"${year}"}`));
    const check = checkOf(build(html), 'content-freshness');
    assert.equal(check.status, 'warning');
    assert.equal(check.value, year);
    assert.match(check.message, /precise to the year/);
  });

  test('an impossible date is rejected rather than rolled over', () => {
    const html = page(body, schemaBlock('{"@type":"Article","dateModified":"2024-02-30"}'));
    assert.match(
      checkOf(build(html), 'content-freshness').message,
      /No publish or update date found/
    );
  });

  test('a recent ISO date passes and is reported as the day it names', () => {
    const day = isoDaysAgo(10);
    const html = page(body, schemaBlock(`{"@type":"Article","dateModified":"${day}"}`));
    const check = checkOf(build(html), 'content-freshness');
    assert.equal(check.status, 'pass');
    assert.equal(check.value, day);
  });

  test('a date far in the future is questioned rather than passed', () => {
    const html = page(
      body,
      schemaBlock(`{"@type":"Article","datePublished":"${isoDaysAgo(-400)}"}`)
    );
    const check = checkOf(build(html), 'content-freshness');
    assert.equal(check.status, 'info');
    assert.match(check.message, /in the future/);
  });

  test('a time element that is not the page date is ignored', () => {
    const day = isoDaysAgo(20);
    const html = page(
      `<main><article><h1>Our events</h1><p>Our next conference runs for three days and tickets are open now.</p>
       <p>The keynote is on <time datetime="${isoDaysAgo(-1200)}">a future date</time>.</p></article></main>`,
      schemaBlock(`{"@type":"Article","dateModified":"${day}"}`)
    );
    const check = checkOf(build(html), 'content-freshness');
    assert.equal(check.status, 'pass');
    assert.equal(check.value, day);
  });

  test('a time element marked as the publish date is read', () => {
    const day = isoDaysAgo(5);
    const html = page(
      `<main><article><header><time itemprop="datePublished" datetime="${day}">recently</time></header>
       <h1>Guide</h1><p>Body copy that is long enough to be the opening answer.</p></article></main>`
    );
    const check = checkOf(build(html), 'content-freshness');
    assert.equal(check.status, 'pass');
    assert.equal(check.value, day);
  });

  test('a date only value keeps its day west of Greenwich', () => {
    const dir = mkdtempSync(join(tmpdir(), 'geo-tz-'));
    const scannerUrl = new URL('../services/seoScanner.ts', import.meta.url).href;
    const script = join(dir, 'freshness-tz.mjs');
    writeFileSync(
      script,
      [
        `const { analyzePage } = await import(${JSON.stringify(scannerUrl)});`,
        'const html = `<!doctype html><html><head><script type="application/ld+json">{"@type":"Article","dateModified":"2026-03-15"}<\\/script></head><body><main><p>Body copy long enough to matter.</p></main></body></html>`;',
        "const report = analyzePage({ html, finalUrl: 'https://example.com/page' });",
        "process.stdout.write(String(report.checks.find((c) => c.id === 'content-freshness').value));",
      ].join('\n')
    );

    const value = execFileSync(process.execPath, ['--import', 'tsx', script], {
      env: { ...process.env, TZ: 'America/Los_Angeles' },
      encoding: 'utf8',
    }).trim();

    assert.equal(
      value,
      '2026-03-15',
      'a UTC-parsed date reports the previous day in a negative offset zone'
    );
  });
});

describe('GEO: question headings need a question', () => {
  test('a statement opening with a question word is not counted as a question', () => {
    const html = page(
      '<main><h1>Will Smith biography and career</h1><p>Body copy that is long enough to open the page.</p><h2>Can openers we tested</h2></main>'
    );
    const check = checkOf(build(html), 'question-headings');
    assert.equal(check.status, 'warning');
    assert.match(String(check.value), /Will Smith/);
  });

  test('marketing headings are not counted as questions', () => {
    const html = page(
      '<main><h1>Why Choose Us</h1><p>Body copy that is long enough to open the page.</p><h2>What We Do</h2></main>'
    );
    assert.equal(statusOf(build(html), 'question-headings'), 'warning');
  });

  test('a heading ending in a question mark passes', () => {
    const html = page(
      '<main><h1>What is a canonical tag?</h1><p>Body copy that is long enough to open the page.</p></main>'
    );
    const check = checkOf(build(html), 'question-headings');
    assert.equal(check.status, 'pass');
    assert.match(String(check.value), /What is a canonical tag\?/);
  });
});

describe('GEO: landmarks are matched by role as well as by tag', () => {
  test('role="main" counts as a main landmark', () => {
    const html = page(
      '<div role="banner">Site</div><div role="main"><h1>Guide</h1><p>Body copy that is long enough to open.</p></div><div role="contentinfo">Footer</div>'
    );
    const check = checkOf(build(html), 'semantic-structure');
    assert.equal(check.status, 'pass');
    assert.match(String(check.value), /main/);
  });

  test('a page of bare divs still fails', () => {
    assert.equal(statusOf(build(page('<div><h1>Title</h1></div>')), 'semantic-structure'), 'fail');
  });
});

describe('GEO: extractable blocks and citations are scoped to the content', () => {
  test('navigation and footer menus are not extractable content', () => {
    const html = page(
      [
        '<nav><ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul></nav>',
        '<main><h1>Guide</h1><p>Body copy that is long enough to be the opening answer here.</p></main>',
        '<footer><ul><li>One</li></ul><ul><li>Two</li></ul></footer>',
      ].join('')
    );
    const check = checkOf(build(html), 'extractable-blocks');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /No lists or tables in the content/);
  });

  test('lists and a table inside the content still pass', () => {
    const html = page(
      '<main><h1>Guide</h1><p>Body copy that is long enough to be the opening answer here.</p><ul><li>One</li></ul><table><tr><td>Cell</td></tr></table></main>'
    );
    assert.equal(statusOf(build(html), 'extractable-blocks'), 'pass');
  });

  test('a nested list is not counted twice', () => {
    const html = page(
      '<main><h1>Guide</h1><p>Body copy that is long enough to be the opening answer here.</p><ul><li>One<ul><li>Nested</li></ul></li></ul></main>'
    );
    const check = checkOf(build(html), 'extractable-blocks');
    assert.equal(check.status, 'warning');
    assert.equal(check.value, 1);
  });

  test('a footer link farm is not sourcing', () => {
    const html = page(
      [
        '<main><h1>Guide</h1><p>Body copy that is long enough to be the opening answer here.</p></main>',
        '<footer><a href="https://twitter.com/x">Twitter</a><a href="https://facebook.com/x">Facebook</a>',
        '<a href="https://linkedin.com/x">LinkedIn</a></footer>',
      ].join('')
    );
    const check = checkOf(build(html), 'citations');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /No outbound links in the content/);
  });

  test('sponsored and reader submitted links do not count as citations', () => {
    const html = page(
      [
        '<main><h1>Guide</h1><p>Body copy that is long enough to be the opening answer here.</p>',
        '<a href="https://partner.example/deal" rel="sponsored nofollow">Our partner</a>',
        '<a href="https://forum.example/thread" rel="ugc">A reader link</a>',
        '<a href="https://source.example/study">The study</a></main>',
      ].join('')
    );
    const check = checkOf(build(html), 'citations');
    assert.equal(check.status, 'warning');
    assert.equal(check.value, 1);
  });

  test('two cited domains inside the content pass', () => {
    const html = page(
      [
        '<main><h1>Guide</h1><p>Body copy that is long enough to be the opening answer here.</p>',
        '<a href="https://developers.google.com/search">Google documentation</a>',
        '<a href="https://schema.org/Article">Schema reference</a></main>',
      ].join('')
    );
    assert.equal(statusOf(build(html), 'citations'), 'pass');
  });
});

describe('GEO: answer schema nested the way Google documents it', () => {
  test('an FAQPage carried by a WebPage through hasPart satisfies answer schema', () => {
    const html = page(
      '<h1>Pricing</h1>',
      schemaBlock(
        '{"@context":"https://schema.org","@type":"WebPage","hasPart":{"@type":"FAQPage","mainEntity":[]}}'
      )
    );
    assert.equal(statusOf(build(html), 'answer-schema'), 'pass');
  });

  test('an Answer reached through subjectOf satisfies answer schema', () => {
    const html = page(
      '<h1>Question</h1>',
      schemaBlock(
        '{"@type":"WebPage","mainEntity":{"@type":"Thing","subjectOf":{"@type":"Answer","text":"Yes"}}}'
      )
    );
    assert.equal(statusOf(build(html), 'answer-schema'), 'pass');
  });

  test('a review author on a product page is not the page author', () => {
    const html = page(
      '<h1>Kettle</h1>',
      schemaBlock(
        '{"@type":"Product","name":"Kettle","review":{"@type":"Review","author":{"@type":"Person","name":"A buyer"}}}'
      )
    );
    assert.equal(statusOf(build(html), 'author-eeat'), 'warning');
  });
});

describe('GEO: a CJK opening paragraph is measured by width', () => {
  test('a 25 character Chinese answer is long enough to quote', () => {
    const html = page(
      '<main><h1>手冲咖啡</h1><p>手冲咖啡大约需要四分钟，只需要滤杯、滤纸、手冲壶和新鲜研磨的咖啡豆。</p></main>'
    );
    assert.equal(statusOf(build(html), 'concise-answer'), 'pass');
  });
});

describe('GEO: question headings in other scripts', () => {
  test('a Chinese heading ending in a fullwidth question mark is a question', () => {
    const html = page(
      '<main><h1>手冲咖啡</h1><h2>手冲咖啡需要哪些器具？</h2><p>滤杯、滤纸和手冲壶。</p></main>'
    );
    assert.equal(statusOf(build(html), 'question-headings'), 'pass');
  });

  test('an Arabic heading ending in the Arabic question mark is a question', () => {
    const html = page('<main><h1>القهوة</h1><h2>كيف تحضر القهوة المقطرة؟</h2><p>نص.</p></main>');
    assert.equal(statusOf(build(html), 'question-headings'), 'pass');
  });
});

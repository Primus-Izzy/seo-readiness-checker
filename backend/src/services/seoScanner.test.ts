import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHtml, calculateScore, robotsBlocksAllCrawlers } from './seoScanner.js';

const manyWords = Array.from({ length: 320 }, (_, i) => `word${i}`).join(' ');

const fullPage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>A perfectly sized page title for SEO testing here</title>
  <meta name="description" content="This is a meta description that is long enough to satisfy the recommended one hundred and twenty to one hundred sixty character range for SEO.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="https://example.com/">
  <link rel="icon" href="/favicon.svg">
  <meta property="og:title" content="OG Title">
  <meta property="og:description" content="OG Description">
  <meta property="og:image" content="https://example.com/img.png">
  <meta property="og:url" content="https://example.com/">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="Twitter Title">
  <meta name="twitter:description" content="Twitter Description">
  <meta name="twitter:image" content="https://example.com/img.png">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite"}</script>
</head>
<body>
  <h1>Main heading</h1>
  <h2>Sub heading</h2>
  <p>${manyWords}</p>
  <a href="/about">About us</a>
  <a href="https://other.example.org">External</a>
  <img src="a.png" alt="described">
</body>
</html>`;

describe('analyzeHtml', () => {
  test('a fully optimized page scores 100 (site-level checks excluded as info)', () => {
    const report = analyzeHtml(fullPage, 'https://example.com/', 500, 2048);
    assert.equal(report.score, 100);
    assert.equal(report.robotsTxt.status, 'info');
    assert.equal(report.sitemap.status, 'info');
  });

  test('canonical is read from the href attribute of the link tag', () => {
    const report = analyzeHtml(fullPage, 'https://example.com/', 500, 2048);
    assert.equal(report.canonical.status, 'pass');
    assert.equal(report.canonical.value, 'https://example.com/');
  });

  test('missing canonical is a warning', () => {
    const report = analyzeHtml('<html><head></head><body></body></html>', 'https://x.com/', 100, 100);
    assert.equal(report.canonical.status, 'warning');
  });

  test('HTTPS check uses the fetched URL, not raw user input', () => {
    const https = analyzeHtml(fullPage, 'https://example.com/', 100, 100);
    assert.equal(https.https.status, 'pass');
    const http = analyzeHtml(fullPage, 'http://example.com/', 100, 100);
    assert.equal(http.https.status, 'fail');
  });

  test('missing robots meta is a pass (defaults to index,follow)', () => {
    const report = analyzeHtml('<html><head></head><body></body></html>', 'https://x.com/', 100, 100);
    assert.equal(report.robots.status, 'pass');
  });

  test('noindex robots meta is a fail', () => {
    const html = '<html><head><meta name="robots" content="noindex, nofollow"></head><body></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.robots.status, 'fail');
  });

  test('short title produces a length warning', () => {
    const html = '<html><head><title>Short</title></head><body></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.title.status, 'warning');
    assert.match(report.title.message, /length \(5\)/);
  });

  test('missing title is a fail', () => {
    const report = analyzeHtml('<html><head></head><body></body></html>', 'https://x.com/', 100, 100);
    assert.equal(report.title.status, 'fail');
  });

  test('multiple H1 tags produce a warning', () => {
    const html = '<html><body><h1>One</h1><h1>Two</h1></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.headings.h1.status, 'warning');
  });

  test('legacy http-equiv charset declaration is detected case-insensitively', () => {
    const html =
      '<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head><body></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.charset.status, 'pass');
  });

  test('images without alt text are counted', () => {
    const html = '<html><body><img src="a.png"><img src="b.png" alt="ok"></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.images.withAlt, 1);
    assert.equal(report.images.withoutAlt, 1);
    assert.equal(report.images.status, 'warning');
  });

  test('word count excludes script and style content', () => {
    const html = `<html><body><p>only four visible words</p><script>${manyWords}</script></body></html>`;
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.content.wordCount.value, 4);
    assert.equal(report.content.wordCount.status, 'fail');
  });

  test('thin content (50-299 words) is a warning', () => {
    const words = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ');
    const report = analyzeHtml(`<html><body><p>${words}</p></body></html>`, 'https://x.com/', 100, 100);
    assert.equal(report.content.wordCount.status, 'warning');
  });

  test('internal and external links are classified by hostname', () => {
    const html = `<html><body>
      <a href="/page">rel</a>
      <a href="https://x.com/other">same host</a>
      <a href="https://elsewhere.com">ext</a>
      <a href="mailto:a@b.c">mail</a>
      <a href="#frag">frag</a>
    </body></html>`;
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.content.internalLinks, 2);
    assert.equal(report.content.externalLinks, 1);
    assert.equal(report.content.links.status, 'pass');
  });

  test('subdomains of the same site count as internal links', () => {
    const html = `<html><body>
      <a href="https://en.wikipedia.org/wiki/SEO">subdomain</a>
      <a href="https://wikipedia.org/">apex</a>
      <a href="https://elsewhere.com">ext</a>
    </body></html>`;
    const report = analyzeHtml(html, 'https://www.wikipedia.org/', 100, 100);
    assert.equal(report.content.internalLinks, 2);
    assert.equal(report.content.externalLinks, 1);
  });

  test('no internal links is a warning', () => {
    const report = analyzeHtml('<html><body></body></html>', 'https://x.com/', 100, 100);
    assert.equal(report.content.links.status, 'warning');
  });

  test('mixed content: http resources on an https page fail', () => {
    const html = '<html><body><img src="http://insecure.com/a.png"><script src="https://ok.com/s.js"></script></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.mixedContent.status, 'fail');
    assert.equal(report.mixedContent.value, 1);
  });

  test('mixed content is not applicable (info) on http pages', () => {
    const report = analyzeHtml('<html><body></body></html>', 'http://x.com/', 100, 100);
    assert.equal(report.mixedContent.status, 'info');
  });

  test('favicon declared via apple-touch-icon counts', () => {
    const html = '<html><head><link rel="apple-touch-icon" href="/icon.png"></head><body></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.favicon.status, 'pass');
  });

  test('invalid JSON-LD is flagged', () => {
    const html =
      '<html><head><script type="application/ld+json">{not valid json}</script></head><body></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.structuredData.status, 'warning');
    assert.match(report.structuredData.message, /invalid JSON/);
  });

  test('JSON-LD @type values are surfaced', () => {
    const html =
      '<html><head><script type="application/ld+json">[{"@type":"Organization"},{"@type":"WebSite"}]</script></head><body></body></html>';
    const report = analyzeHtml(html, 'https://x.com/', 100, 100);
    assert.equal(report.structuredData.status, 'pass');
    assert.equal(report.structuredData.value, 'Organization, WebSite');
  });
});

describe('robotsBlocksAllCrawlers', () => {
  test('Disallow: / under User-agent: * blocks all', () => {
    assert.equal(robotsBlocksAllCrawlers('User-agent: *\nDisallow: /'), true);
  });

  test('Disallow: / aimed at a specific bot does not block all', () => {
    const txt = 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /w/\nAllow: /';
    assert.equal(robotsBlocksAllCrawlers(txt), false);
  });

  test('grouped user-agents including * are detected', () => {
    const txt = 'User-agent: BadBot\nUser-agent: *\nDisallow: /';
    assert.equal(robotsBlocksAllCrawlers(txt), true);
  });

  test('comments and blank lines are ignored', () => {
    const txt = '# block nothing\nUser-agent: *\nDisallow:\n';
    assert.equal(robotsBlocksAllCrawlers(txt), false);
  });
});

describe('calculateScore', () => {
  test('info checks are excluded from the denominator', () => {
    const report = analyzeHtml(fullPage, 'https://example.com/', 500, 2048);
    // robotsTxt + sitemap are info → still a perfect score
    assert.equal(calculateScore(report), 100);
    // flipping an info check to fail must lower the score
    report.robotsTxt = { status: 'fail', message: '' };
    assert.ok(calculateScore(report) < 100);
  });

  test('all check categories contribute to the score', () => {
    const report = analyzeHtml(fullPage, 'https://example.com/', 500, 2048);
    report.twitterCard.image = { status: 'fail', message: '' };
    report.performance.pageSize = { status: 'fail', message: '' };
    report.images.status = 'fail';
    const score = calculateScore(report);
    assert.ok(score < 100, `expected below 100, got ${score}`);
  });
});

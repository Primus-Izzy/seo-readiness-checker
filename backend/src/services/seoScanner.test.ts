import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHtml } from './seoScanner.js';

const fullPage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>A perfectly sized page title for SEO testing here</title>
  <meta name="description" content="This is a meta description that is long enough to satisfy the recommended one hundred and twenty to one hundred sixty character range for SEO.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="https://example.com/">
  <meta property="og:title" content="OG Title">
  <meta property="og:description" content="OG Description">
  <meta property="og:image" content="https://example.com/img.png">
  <meta property="og:url" content="https://example.com/">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="Twitter Title">
  <meta name="twitter:description" content="Twitter Description">
  <meta name="twitter:image" content="https://example.com/img.png">
  <script type="application/ld+json">{"@context":"https://schema.org"}</script>
</head>
<body>
  <h1>Main heading</h1>
  <h2>Sub heading</h2>
  <img src="a.png" alt="described">
</body>
</html>`;

describe('analyzeHtml', () => {
  test('a fully optimized page scores 100', () => {
    const report = analyzeHtml(fullPage, 'https://example.com/', 500, 2048);
    assert.equal(report.score, 100);
    assert.equal(report.title.status, 'pass');
    assert.equal(report.description.status, 'pass');
  });

  test('canonical is read from the href attribute of the link tag', () => {
    const report = analyzeHtml(fullPage, 'https://example.com/', 500, 2048);
    assert.equal(report.canonical.status, 'pass');
    assert.equal(report.canonical.value, 'https://example.com/');
  });

  test('missing canonical is a warning, not silently wrong', () => {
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
});

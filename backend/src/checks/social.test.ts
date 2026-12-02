import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePage } from '../services/seoScanner.js';
import type { CheckResult, SeoReport } from '../types/seo.js';

function build(html: string, finalUrl = 'https://example.com/page'): SeoReport {
  return analyzePage({
    html,
    finalUrl,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    statusCode: 200,
    redirectChain: [finalUrl],
    loadTimeMs: 300,
  });
}

function checkOf(report: SeoReport, id: string): CheckResult {
  const check = report.checks.find((c) => c.id === id);
  assert.ok(check, `expected a check with id "${id}"`);
  return check;
}

/** Wraps head markup in a document the scanner will accept. */
function head(inner: string): string {
  return `<!doctype html><html lang="en"><head>${inner}</head><body><p>Body copy.</p></body></html>`;
}

describe('twitter:card vocabulary', () => {
  test('a typo warns instead of passing', () => {
    const check = checkOf(
      build(head('<meta name="twitter:card" content="summry_large_image">')),
      'twitter-card'
    );
    assert.equal(check.status, 'warning');
    assert.match(check.message, /summary_large_image/);
  });

  test('summary_large_image passes', () => {
    const check = checkOf(
      build(head('<meta name="twitter:card" content="summary_large_image">')),
      'twitter-card'
    );
    assert.equal(check.status, 'pass');
  });

  test('player passes', () => {
    assert.equal(
      checkOf(build(head('<meta name="twitter:card" content="player">')), 'twitter-card').status,
      'pass'
    );
  });

  test('a missing card still fails', () => {
    assert.equal(checkOf(build(head('')), 'twitter-card').status, 'fail');
  });
});

describe('og:type vocabulary', () => {
  test('webpage warns because the value is website', () => {
    const check = checkOf(build(head('<meta property="og:type" content="webpage">')), 'og-type');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /website/);
  });

  test('website passes', () => {
    assert.equal(
      checkOf(build(head('<meta property="og:type" content="website">')), 'og-type').status,
      'pass'
    );
  });

  test('a music subtype passes', () => {
    assert.equal(
      checkOf(build(head('<meta property="og:type" content="music.song">')), 'og-type').status,
      'pass'
    );
  });

  test('a missing og:type still fails', () => {
    assert.equal(checkOf(build(head('')), 'og-type').status, 'fail');
  });
});

describe('image verdicts agree with each other', () => {
  test('a relative og:image with no twitter:image fails both checks', () => {
    const html = head('<meta property="og:image" content="/img/preview.png">');
    const report = build(html);
    assert.equal(checkOf(report, 'og-image-absolute').status, 'fail');
    const twitter = checkOf(report, 'twitter-image');
    assert.equal(twitter.status, 'fail');
    assert.match(twitter.message, /relative path/);
  });

  test('an absolute og:image lets twitter:image fall back with a warning', () => {
    const html = head('<meta property="og:image" content="https://cdn.example.com/a.jpg">');
    const report = build(html);
    assert.equal(checkOf(report, 'og-image-absolute').status, 'pass');
    assert.equal(checkOf(report, 'twitter-image').status, 'warning');
  });

  test('a protocol relative og:image gets its own warning and still serves as a fallback', () => {
    const html = head('<meta property="og:image" content="//cdn.example.com/a.jpg">');
    const report = build(html);
    const absolute = checkOf(report, 'og-image-absolute');
    assert.equal(absolute.status, 'warning');
    assert.match(absolute.message, /scheme/);
    assert.match(absolute.message, /https:\/\/cdn\.example\.com\/a\.jpg/);
    assert.equal(checkOf(report, 'twitter-image').status, 'warning');
  });

  test('an explicit twitter:image passes whatever og:image says', () => {
    const html = head(
      '<meta property="og:image" content="/img/preview.png"><meta name="twitter:image" content="https://cdn.example.com/a.jpg">'
    );
    assert.equal(checkOf(build(html), 'twitter-image').status, 'pass');
  });

  test('no image at all fails both without mentioning a fallback path', () => {
    const report = build(head(''));
    assert.equal(checkOf(report, 'og-image').status, 'fail');
    assert.equal(checkOf(report, 'og-image-absolute').status, 'info');
    assert.equal(checkOf(report, 'twitter-image').status, 'fail');
  });
});

describe('attribute matching follows HTML rules', () => {
  test('property="OG:TITLE" is detected and feeds the twitter fallback', () => {
    const report = build(head('<meta property="OG:TITLE" content="Shared headline">'));
    assert.equal(checkOf(report, 'og-title').status, 'pass');
    assert.equal(checkOf(report, 'twitter-title').status, 'warning');
  });

  test('name="TWITTER:CARD" is detected', () => {
    const html = head('<meta name="TWITTER:CARD" content="summary">');
    assert.equal(checkOf(build(html), 'twitter-card').status, 'pass');
  });

  test('og tags written on name instead of property are read', () => {
    const html = head('<meta name="og:description" content="A shared summary.">');
    assert.equal(checkOf(build(html), 'og-description').status, 'pass');
  });
});

describe('og:type covers the object types platforms document', () => {
  for (const type of ['product', 'product.item', 'place', 'restaurant.restaurant']) {
    test(`"${type}" passes`, () => {
      assert.equal(
        checkOf(build(head(`<meta property="og:type" content="${type}">`)), 'og-type').status,
        'pass'
      );
    });
  }
});

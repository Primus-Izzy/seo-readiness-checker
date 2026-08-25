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

describe('robots meta directives', () => {
  test('content="none" fails because it means noindex, nofollow', () => {
    const check = checkOf(build(head('<meta name="robots" content="none">')), 'robots-meta');
    assert.equal(check.status, 'fail');
    assert.match(check.message, /none/);
  });

  test('content="NOINDEX" fails whatever the case', () => {
    assert.equal(checkOf(build(head('<meta name="robots" content="NOINDEX">')), 'robots-meta').status, 'fail');
  });

  test('none is found among other directives', () => {
    const html = head('<meta name="robots" content="max-snippet:-1, none">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'fail');
  });

  test('none on the googlebot tag fails even when the robots tag is permissive', () => {
    const html = head('<meta name="robots" content="all"><meta name="googlebot" content="none">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'fail');
  });

  test('a directive that merely contains the word none still passes', () => {
    const html = head('<meta name="robots" content="notranslate, noneofthese">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'pass');
  });

  test('index, follow passes', () => {
    assert.equal(checkOf(build(head('<meta name="robots" content="index, follow">')), 'robots-meta').status, 'pass');
  });

  test('a space separated list is tokenized too', () => {
    const html = head('<meta name="robots" content="noindex nofollow">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'fail');
  });

  test('nofollow alone stays a warning', () => {
    assert.equal(checkOf(build(head('<meta name="robots" content="nofollow">')), 'robots-meta').status, 'warning');
  });

  test('an expired unavailable_after fails', () => {
    const html = head('<meta name="robots" content="unavailable_after: 2020-01-01">');
    const check = checkOf(build(html), 'robots-meta');
    assert.equal(check.status, 'fail');
    assert.match(check.message, /unavailable_after/);
  });

  test('an unavailable_after in the future passes', () => {
    const html = head('<meta name="robots" content="unavailable_after: 2099-01-01">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'pass');
  });

  test('no robots tag still passes on the index, follow default', () => {
    assert.equal(checkOf(build(head('')), 'robots-meta').status, 'pass');
  });
});

describe('canonical target comparison', () => {
  test('a canonical on the same address passes', () => {
    const html = head('<link rel="canonical" href="https://example.com/page">');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });

  test('a canonical pointing at page one of a paginated set does not pass', () => {
    const html = head('<link rel="canonical" href="https://example.com/page?page=1">');
    const check = checkOf(build(html, 'https://example.com/page?page=7'), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /query string/);
  });

  test('a scheme mismatch is named', () => {
    const html = head('<link rel="canonical" href="http://example.com/page">');
    const check = checkOf(build(html), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /scheme/);
  });

  test('a path that differs only in case is named', () => {
    const html = head('<link rel="canonical" href="https://example.com/PAGE">');
    const check = checkOf(build(html), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /path/);
  });

  test('a different host is named', () => {
    const html = head('<link rel="canonical" href="https://other.com/page">');
    const check = checkOf(build(html), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /host/);
  });

  test('every differing component is listed at once', () => {
    const html = head('<link rel="canonical" href="http://other.com/elsewhere?a=1">');
    const check = checkOf(build(html), 'canonical-self');
    assert.match(check.message, /scheme and host and path and query string differ/);
  });

  test('a trailing slash alone is not a difference', () => {
    const html = head('<link rel="canonical" href="https://example.com/page/">');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });

  test('the same query in a different order is not a difference', () => {
    const html = head('<link rel="canonical" href="https://example.com/page?b=2&a=1">');
    const check = checkOf(build(html, 'https://example.com/page?a=1&b=2'), 'canonical-self');
    assert.equal(check.status, 'pass');
  });

  test('www is still treated as the same host', () => {
    const html = head('<link rel="canonical" href="https://www.example.com/page">');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });
});

describe('attribute matching follows HTML rules', () => {
  const description =
    'This meta description is long enough to satisfy the recommended one hundred and twenty to one hundred sixty character range for snippets.';

  test('name="Description" reads the same as the lower case form', () => {
    const upper = checkOf(build(head(`<meta name="Description" content="${description}">`)), 'description');
    const lower = checkOf(build(head(`<meta name="description" content="${description}">`)), 'description');
    assert.equal(upper.status, lower.status);
    assert.equal(upper.status, 'pass');
  });

  test('name="Viewport" is detected', () => {
    const html = head('<meta name="Viewport" content="width=device-width, initial-scale=1">');
    assert.equal(checkOf(build(html), 'viewport').status, 'pass');
  });

  test('name="ROBOTS" with noindex fails', () => {
    assert.equal(checkOf(build(head('<meta name="ROBOTS" content="noindex">')), 'robots-meta').status, 'fail');
  });

  test('name="Keywords" is flagged as obsolete', () => {
    assert.equal(checkOf(build(head('<meta name="Keywords" content="seo, tools">')), 'meta-keywords').status, 'warning');
  });

  test('rel="alternate canonical" counts as a canonical', () => {
    const html = head('<link rel="alternate canonical" href="https://example.com/page">');
    assert.equal(checkOf(build(html), 'canonical').status, 'pass');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });
});

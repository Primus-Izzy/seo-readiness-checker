import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, type ContextInput, type ScanContext } from './context.js';
import { performanceChecks } from './performance.js';
import type { CheckResult, CheckStatus } from '../types/seo.js';

const HTML =
  '<!doctype html><html lang="en"><head><title>T</title></head><body><p>Body</p></body></html>';

function contextFor(overrides: Partial<ContextInput> = {}): ScanContext {
  return buildContext({
    html: HTML,
    finalUrl: 'https://example.com/page',
    headers: { 'content-type': 'text/html; charset=utf-8' },
    redirectChain: ['https://example.com/page'],
    loadTimeMs: 300,
    ...overrides,
  });
}

function run(overrides: Partial<ContextInput> = {}): CheckResult[] {
  return performanceChecks(contextFor(overrides));
}

function checkFor(results: CheckResult[], id: string): CheckResult {
  const found = results.find((c) => c.id === id);
  assert.ok(found, `expected a check with id "${id}"`);
  return found;
}

function statusOf(results: CheckResult[], id: string): CheckStatus {
  return checkFor(results, id).status;
}

function head(markup: string): string {
  return `<!doctype html><html><head><title>T</title>${markup}</head><body><p>Body</p></body></html>`;
}

/** cheerio always materialises html, head and body, so those three are the floor. */
function htmlWithElements(target: number): string {
  const divs = Math.max(0, target - 3);
  return `<html><head></head><body>${'<div></div>'.repeat(divs)}</body></html>`;
}

function imagesHtml(total: number, withDimensions: number): string {
  const tags = Array.from({ length: total }, (_, i) =>
    i < withDimensions ? `<img src="${i}.png" width="60" height="40">` : `<img src="${i}.png">`
  ).join('');
  return `<html><head></head><body>${tags}</body></html>`;
}

describe('response time', () => {
  const cases: Array<[number, CheckStatus]> = [
    [1, 'pass'],
    [999, 'pass'],
    [1000, 'warning'],
    [2499, 'warning'],
    [2500, 'fail'],
  ];

  for (const [ms, expected] of cases) {
    test(`${ms}ms is a ${expected}`, () => {
      assert.equal(statusOf(run({ loadTimeMs: ms }), 'response-time'), expected);
    });
  }

  test('an unmeasured fetch is reported as unmeasured, not as instant', () => {
    const results = run({ loadTimeMs: 0 });
    assert.equal(statusOf(results, 'response-time'), 'info');
    assert.match(checkFor(results, 'response-time').message, /not measured/);
  });

  test('the number is described as a server side fetch, not as field data', () => {
    const message = checkFor(run({ loadTimeMs: 300 }), 'response-time').message;
    assert.match(message, /server side fetch/);
    assert.doesNotMatch(message, /Core Web Vital|real user|field data/i);
  });

  test('when the request was redirected, the timing is for the final response and the hops are scored elsewhere', () => {
    const results = run({
      loadTimeMs: 1200,
      redirectChain: ['http://example.com/', 'https://example.com/', 'https://example.com/page'],
    });
    const message = checkFor(results, 'response-time').message;
    assert.match(message, /final response/);
    assert.match(message, /2 redirect hop\(s\) before it are scored under Redirect Chain/);
  });

  test('with no redirects the message does not mention hops', () => {
    assert.doesNotMatch(checkFor(run({ loadTimeMs: 300 }), 'response-time').message, /redirect/);
  });
});

describe('html size', () => {
  const cases: Array<[number, CheckStatus]> = [
    [299 * 1024, 'pass'],
    [300 * 1024 - 1, 'pass'],
    [300 * 1024, 'warning'],
    [799 * 1024, 'warning'],
    [800 * 1024 - 1, 'warning'],
    [800 * 1024, 'fail'],
  ];

  for (const [bytes, expected] of cases) {
    test(`${bytes} bytes is a ${expected}`, () => {
      assert.equal(statusOf(run({ htmlBytes: bytes }), 'html-size'), expected);
    });
  }

  test('the reported figure names the uncompressed size', () => {
    const results = run({ htmlBytes: 300 * 1024 });
    assert.equal(checkFor(results, 'html-size').value, 300);
    assert.match(checkFor(results, 'html-size').message, /uncompressed/);
  });
});

describe('render blocking resources', () => {
  test('a plain head script and a stylesheet both block', () => {
    const results = run({
      html: head('<script src="/a.js"></script><link rel="stylesheet" href="/a.css">'),
    });
    assert.equal(statusOf(results, 'render-blocking'), 'warning');
    assert.equal(checkFor(results, 'render-blocking').value, 2);
  });

  test('a print stylesheet does not block the first paint', () => {
    const results = run({ html: head('<link rel="stylesheet" media="print" href="/print.css">') });
    assert.equal(statusOf(results, 'render-blocking'), 'pass');
  });

  test('the async CSS pattern is not counted as blocking', () => {
    const results = run({
      html: head(`<link rel="stylesheet" media="print" onload="this.media='all'" href="/a.css">`),
    });
    assert.equal(statusOf(results, 'render-blocking'), 'pass');
  });

  test('media="not all" and a disabled stylesheet do not block', () => {
    const results = run({
      html: head(
        '<link rel="stylesheet" media="not all" href="/a.css"><link rel="stylesheet" disabled href="/b.css">'
      ),
    });
    assert.equal(statusOf(results, 'render-blocking'), 'pass');
  });

  test('a stylesheet declared with several rel tokens is still counted', () => {
    const results = run({ html: head('<link rel="preload stylesheet" href="/a.css">') });
    assert.equal(statusOf(results, 'render-blocking'), 'warning');
    assert.equal(checkFor(results, 'render-blocking').value, 1);
  });

  test('a preload link that is not a stylesheet does not count', () => {
    const results = run({ html: head('<link rel="preload" as="style" href="/a.css">') });
    assert.equal(statusOf(results, 'render-blocking'), 'pass');
  });

  test('defer, async, module and nomodule scripts do not block', () => {
    const results = run({
      html: head(
        '<script src="/a.js" defer></script><script src="/b.js" async></script>' +
          '<script type="module" src="/c.js"></script><script nomodule src="/d.js"></script>'
      ),
    });
    assert.equal(statusOf(results, 'render-blocking'), 'pass');
  });

  test('a script the parser does not execute does not block', () => {
    const results = run({
      html: head(
        '<script type="importmap" src="/map.json"></script><script type="application/json" src="/d.json"></script>'
      ),
    });
    assert.equal(statusOf(results, 'render-blocking'), 'pass');
  });

  test('five blocking resources fail', () => {
    const results = run({
      html: head(
        '<script src="/a.js"></script><script src="/b.js"></script><script src="/c.js"></script>' +
          '<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css">'
      ),
    });
    assert.equal(statusOf(results, 'render-blocking'), 'fail');
    assert.equal(checkFor(results, 'render-blocking').value, 5);
  });
});

describe('dom size', () => {
  const cases: Array<[number, CheckStatus]> = [
    [1499, 'pass'],
    [1500, 'warning'],
    [2999, 'warning'],
    [3000, 'fail'],
  ];

  for (const [target, expected] of cases) {
    test(`${target} elements is a ${expected}`, () => {
      const ctx = contextFor({ html: htmlWithElements(target) });
      assert.equal(ctx.elementCount, target, 'fixture did not produce the intended element count');
      assert.equal(statusOf(performanceChecks(ctx), 'dom-size'), expected);
    });
  }
});

describe('image dimensions', () => {
  test('a page with no images has nothing to measure', () => {
    assert.equal(statusOf(run(), 'image-dimensions'), 'info');
  });

  test('every image sized is a pass', () => {
    assert.equal(statusOf(run({ html: imagesHtml(4, 4) }), 'image-dimensions'), 'pass');
  });

  test('a quarter of the images unsized is a warning', () => {
    assert.equal(statusOf(run({ html: imagesHtml(4, 3) }), 'image-dimensions'), 'warning');
  });

  test('more than a quarter unsized fails', () => {
    assert.equal(statusOf(run({ html: imagesHtml(3, 2) }), 'image-dimensions'), 'fail');
  });

  test('the only image on the page having no dimensions is a failure, not a warning', () => {
    assert.equal(statusOf(run({ html: imagesHtml(1, 0) }), 'image-dimensions'), 'fail');
  });

  test('the responsive image rule does not count as reserved space', () => {
    const html = '<html><body><img src="a.png" style="max-width:100%;height:auto"></body></html>';
    assert.notEqual(statusOf(run({ html }), 'image-dimensions'), 'pass');
  });
});

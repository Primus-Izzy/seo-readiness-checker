import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, type ContextInput, type SiteResources } from './context.js';
import { technicalChecks } from './technical.js';
import type { CheckResult, CheckStatus } from '../types/seo.js';

const HTML =
  '<!doctype html><html lang="en"><head><title>T</title></head><body><p>Body</p></body></html>';

/** Big enough that compression would genuinely save something. */
const LARGE_HTML = `<!doctype html><html><head><title>T</title></head><body><p>${'filler '.repeat(400)}</p></body></html>`;

const SITE: SiteResources = {
  robotsTxt: { found: true, text: 'User-agent: *\nAllow: /', outcome: 'found' },
  sitemap: {
    found: true,
    url: 'https://example.com/sitemap.xml',
    source: 'robots',
    outcome: 'found',
  },
  faviconFallback: true,
  llmsTxt: { found: true, outcome: 'found' },
};

function run(overrides: Partial<ContextInput> = {}): CheckResult[] {
  return technicalChecks(
    buildContext({
      html: HTML,
      finalUrl: 'https://example.com/page',
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-encoding': 'gzip',
        'strict-transport-security': 'max-age=63072000',
        'x-content-type-options': 'nosniff',
      },
      redirectChain: ['https://example.com/page'],
      site: SITE,
      ...overrides,
    })
  );
}

function checkFor(results: CheckResult[], id: string): CheckResult {
  const found = results.find((c) => c.id === id);
  assert.ok(found, `expected a check with id "${id}"`);
  return found;
}

function statusOf(results: CheckResult[], id: string): CheckStatus {
  return checkFor(results, id).status;
}

function body(markup: string): string {
  return `<!doctype html><html><head><title>T</title></head><body>${markup}</body></html>`;
}

function head(markup: string): string {
  return `<!doctype html><html><head><title>T</title>${markup}</head><body><p>Body</p></body></html>`;
}

function jsonLd(payload: string): string {
  return head(`<script type="application/ld+json">${payload}</script>`);
}

describe('response header lookups', () => {
  test('a header name in another case is still found', () => {
    const results = run({
      headers: {
        'Content-Type': 'text/html',
        'Content-Encoding': 'br',
        'Strict-Transport-Security': 'max-age=63072000',
        'X-Content-Type-Options': 'nosniff',
      },
    });
    assert.equal(statusOf(results, 'compression'), 'pass');
    assert.equal(statusOf(results, 'hsts'), 'pass');
    assert.equal(statusOf(results, 'content-type-options'), 'pass');
  });

  test('a header carrying several comma separated values is read as a token list', () => {
    const results = run({
      headers: { 'content-encoding': 'gzip, br', 'x-content-type-options': 'NOSNIFF, nosniff' },
    });
    assert.equal(statusOf(results, 'compression'), 'pass');
    assert.equal(statusOf(results, 'content-type-options'), 'pass');
  });
});

describe('hsts', () => {
  test('max-age=0 does not pass, because it deletes the HTTPS-only rule', () => {
    const results = run({ headers: { 'strict-transport-security': 'max-age=0' } });
    assert.equal(statusOf(results, 'hsts'), 'warning');
    assert.match(checkFor(results, 'hsts').message, /max-age=0/);
  });

  test('a header with no max-age does not pass', () => {
    const results = run({ headers: { 'strict-transport-security': 'enabled' } });
    assert.equal(statusOf(results, 'hsts'), 'warning');
    assert.match(checkFor(results, 'hsts').message, /no max-age/);
  });

  test('a max-age shorter than a day is a warning', () => {
    assert.equal(
      statusOf(run({ headers: { 'strict-transport-security': 'max-age=600' } }), 'hsts'),
      'warning'
    );
  });

  test('max-age is matched whatever its case, and extra directives do not break it', () => {
    const results = run({
      headers: { 'strict-transport-security': 'MAX-AGE=63072000; includeSubDomains; preload' },
    });
    assert.equal(statusOf(results, 'hsts'), 'pass');
    assert.match(checkFor(results, 'hsts').message, /730 days/);
  });

  test('no header at all is a warning, and an HTTP page is not applicable', () => {
    assert.equal(statusOf(run({ headers: { 'content-type': 'text/html' } }), 'hsts'), 'warning');
    assert.equal(statusOf(run({ finalUrl: 'http://example.com/page' }), 'hsts'), 'info');
  });
});

describe('compression', () => {
  test('a small response that did not compress is not a warning', () => {
    const results = run({ html: HTML, headers: { 'content-type': 'text/html' } });
    assert.equal(statusOf(results, 'compression'), 'info');
    assert.match(checkFor(results, 'compression').message, /too small/);
  });

  test('a large uncompressed response is still a warning', () => {
    const results = run({ html: LARGE_HTML, headers: { 'content-type': 'text/html' } });
    assert.equal(statusOf(results, 'compression'), 'warning');
  });

  test('an encoding this check has not heard of still counts as compressed', () => {
    for (const encoding of ['zstd', 'exi', 'pack200-gzip', 'x-gzip']) {
      const results = run({ html: LARGE_HTML, headers: { 'content-encoding': encoding } });
      assert.equal(
        statusOf(results, 'compression'),
        'pass',
        `${encoding} should count as compressed`
      );
    }
  });

  test('identity means no encoding was applied', () => {
    const results = run({ html: LARGE_HTML, headers: { 'content-encoding': 'identity' } });
    assert.equal(statusOf(results, 'compression'), 'warning');
  });

  test('with no response headers at all, compression is reported as not measured', () => {
    const results = run({ html: LARGE_HTML, headers: {} });
    assert.equal(statusOf(results, 'compression'), 'info');
    assert.match(checkFor(results, 'compression').message, /not measured/);
  });
});

describe('mixed content', () => {
  const cases: Array<[string, string]> = [
    ['img srcset', '<img srcset="http://cdn.example/a.png 1x, https://cdn.example/b.png 2x">'],
    ['picture source srcset', '<picture><source srcset="http://cdn.example/a.webp"></picture>'],
    ['embed', '<embed src="http://cdn.example/player.swf">'],
    ['object data', '<object data="http://cdn.example/doc.pdf"></object>'],
    ['form action', '<form action="http://example.com/subscribe"><input name="email"></form>'],
    ['video poster', '<video poster="http://cdn.example/poster.jpg"></video>'],
  ];

  for (const [label, markup] of cases) {
    test(`${label} is counted as insecure`, () => {
      assert.equal(statusOf(run({ html: body(markup) }), 'mixed-content'), 'fail');
    });
  }

  test('a preload link and an imagesrcset are counted as insecure', () => {
    const markup =
      '<link rel="preload" as="image" href="http://cdn.example/hero.png" imagesrcset="http://cdn.example/hero@2x.png 2x">';
    const results = run({ html: head(markup) });
    assert.equal(statusOf(results, 'mixed-content'), 'fail');
    assert.match(checkFor(results, 'mixed-content').message, /^2 http:\/\//);
  });

  test('a prefetch link is counted as insecure', () => {
    assert.equal(
      statusOf(
        run({ html: head('<link rel="prefetch" href="http://cdn.example/next.js">') }),
        'mixed-content'
      ),
      'fail'
    );
  });

  test('a stylesheet declared with several rel tokens is still scanned', () => {
    assert.equal(
      statusOf(
        run({ html: head('<link rel="preload stylesheet" href="http://cdn.example/a.css">') }),
        'mixed-content'
      ),
      'fail'
    );
  });

  test('protocol relative and https subresources are clean', () => {
    const markup =
      '<img src="//cdn.example/a.png"><img srcset="//cdn.example/b.png 1x"><script src="https://cdn.example/a.js"></script>';
    assert.equal(statusOf(run({ html: body(markup) }), 'mixed-content'), 'pass');
  });

  test('an http:// hyperlink is not a subresource', () => {
    assert.equal(
      statusOf(
        run({ html: body('<a href="http://example.org/">Other site</a>') }),
        'mixed-content'
      ),
      'pass'
    );
  });

  test('the reported value stays short even for very long URLs', () => {
    const long = `http://cdn.example/${'segment/'.repeat(40)}a.png`;
    const results = run({ html: body(`<img src="${long}">`) });
    assert.ok((checkFor(results, 'mixed-content').value as string).length <= 200);
  });
});

describe('favicon', () => {
  test('rel="shortcut icon" is detected', () => {
    assert.equal(
      statusOf(run({ html: head('<link rel="shortcut icon" href="/f.ico">') }), 'favicon'),
      'pass'
    );
  });

  test('a rel token in another case is detected', () => {
    assert.equal(
      statusOf(run({ html: head('<link rel="ICON" href="/f.svg">') }), 'favicon'),
      'pass'
    );
  });

  test('an apple touch icon counts as a declared favicon', () => {
    assert.equal(
      statusOf(run({ html: head('<link rel="apple-touch-icon" href="/touch.png">') }), 'favicon'),
      'pass'
    );
  });

  test('a rel with no href is not a favicon', () => {
    const results = run({
      html: head('<link rel="icon">'),
      site: { ...SITE, faviconFallback: false },
    });
    assert.equal(statusOf(results, 'favicon'), 'warning');
  });

  test('an unprobed or unreadable fallback is not evaluated rather than reported missing', () => {
    const results = run({ html: HTML, site: { ...SITE, faviconFallback: null } });
    assert.equal(statusOf(results, 'favicon'), 'info');
    assert.match(checkFor(results, 'favicon').message, /could not be read/);
  });

  test('a probed and missing fallback says so', () => {
    const results = run({ html: HTML, site: { ...SITE, faviconFallback: false } });
    assert.equal(statusOf(results, 'favicon'), 'warning');
    assert.match(checkFor(results, 'favicon').message, /favicon\.ico/);
  });
});

describe('redirect chain', () => {
  const chain = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/hop${i}`);

  test('a chain holding only the requested URL is no redirects', () => {
    assert.equal(statusOf(run({ redirectChain: chain(1) }), 'redirects'), 'pass');
    assert.match(checkFor(run({ redirectChain: chain(1) }), 'redirects').message, /No redirects/);
  });

  test('two entries is one hop', () => {
    assert.match(checkFor(run({ redirectChain: chain(2) }), 'redirects').message, /One redirect/);
  });

  test('three entries is two hops and a warning', () => {
    const results = run({ redirectChain: chain(3) });
    assert.equal(statusOf(results, 'redirects'), 'warning');
    assert.match(checkFor(results, 'redirects').message, /^2 redirects/);
  });

  test('five entries is four hops and a failure', () => {
    const results = run({ redirectChain: chain(5) });
    assert.equal(statusOf(results, 'redirects'), 'fail');
    assert.match(checkFor(results, 'redirects').message, /^4 redirects/);
  });

  test('an empty chain does not report a negative hop count', () => {
    assert.equal(statusOf(run({ redirectChain: [] }), 'redirects'), 'pass');
  });

  test('a long chain is summarised rather than joined in full', () => {
    const value = checkFor(run({ redirectChain: chain(8) }), 'redirects').value as string;
    assert.match(value, /6 more/);
    assert.ok(value.length <= 160, `value was ${value.length} characters`);
  });
});

describe('structured data', () => {
  test('a top level array of nodes is read', () => {
    const results = run({ html: jsonLd('[{"@type":"Organization"},{"@type":"WebSite"}]') });
    assert.equal(statusOf(results, 'structured-data'), 'pass');
    assert.equal(statusOf(results, 'schema-core-types'), 'pass');
  });

  test('an @graph container is read', () => {
    const results = run({
      html: jsonLd(
        '{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"WebPage"}]}'
      ),
    });
    assert.equal(statusOf(results, 'structured-data'), 'pass');
    assert.match(checkFor(results, 'schema-core-types').message, /Organization/);
  });

  test('a byte order mark ahead of the JSON is not reported as invalid', () => {
    const results = run({ html: jsonLd('\uFEFF{"@type":"Organization"}') });
    assert.equal(statusOf(results, 'structured-data'), 'pass');
    assert.equal(statusOf(results, 'schema-core-types'), 'pass');
  });

  test('a zero width space ahead of the JSON is recovered', () => {
    const results = run({ html: jsonLd('\u200B{"@type":"Organization"}') });
    assert.equal(statusOf(results, 'structured-data'), 'pass');
    assert.equal(statusOf(results, 'schema-core-types'), 'pass');
  });

  test('genuinely broken JSON is still reported as invalid', () => {
    const results = run({ html: jsonLd('{nope}') });
    assert.equal(statusOf(results, 'structured-data'), 'warning');
    assert.match(checkFor(results, 'structured-data').message, /invalid JSON/);
  });

  test('a full schema.org URL as @type counts as a core type', () => {
    const results = run({ html: jsonLd('{"@type":"https://schema.org/Organization"}') });
    assert.equal(statusOf(results, 'schema-core-types'), 'pass');
    assert.match(checkFor(results, 'schema-core-types').message, /Organization/);
    assert.doesNotMatch(checkFor(results, 'schema-core-types').message, /schema\.org/);
  });

  test('a schema: prefixed @type counts as a core type', () => {
    assert.equal(
      statusOf(run({ html: jsonLd('{"@type":"schema:WebSite"}') }), 'schema-core-types'),
      'pass'
    );
  });

  test('schema with no core type is a warning', () => {
    assert.equal(
      statusOf(run({ html: jsonLd('{"@type":"Recipe"}') }), 'schema-core-types'),
      'warning'
    );
  });
});

describe('value discipline', () => {
  test('the schema type list is capped at a handful plus a count', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => `{"@type":"CustomType${i}"}`).join(',');
    const results = run({ html: jsonLd(`[${nodes}]`) });
    const value = checkFor(results, 'structured-data').value as string;
    assert.match(value, /and 24 more$/);
    assert.equal(value.split(', ').length, 6);
    assert.ok(value.length <= 300, `value was ${value.length} characters`);
  });

  test('a single absurdly long @type cannot stretch the value', () => {
    const results = run({ html: jsonLd(`{"@type":"${'A'.repeat(5000)}"}`) });
    const value = checkFor(results, 'structured-data').value as string;
    assert.ok(value.length <= 60, `value was ${value.length} characters`);
  });
});

describe('header checks when no response headers were captured', () => {
  test('pasted HTML is not told it lacks HSTS and nosniff headers it never had a chance to send', () => {
    const results = run({ headers: {} });
    assert.equal(statusOf(results, 'hsts'), 'info');
    assert.equal(statusOf(results, 'content-type-options'), 'info');
    assert.equal(statusOf(results, 'compression'), 'info');
  });

  test('a real response without those headers still warns', () => {
    const results = run({ headers: { 'content-type': 'text/html' }, html: LARGE_HTML });
    assert.equal(statusOf(results, 'hsts'), 'warning');
    assert.equal(statusOf(results, 'content-type-options'), 'warning');
    assert.equal(statusOf(results, 'compression'), 'warning');
  });
});

describe('core schema types nested inside other nodes', () => {
  test('a WebPage reached through subjectOf counts as a core type', () => {
    const results = run({ html: jsonLd('{"@type":"Product","subjectOf":{"@type":"WebPage"}}') });
    assert.equal(statusOf(results, 'schema-core-types'), 'pass');
  });
});

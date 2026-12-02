import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, type SiteResources } from './context.js';
import { crawlChecks } from './crawl.js';
import type { CheckResult, CheckStatus } from '../types/seo.js';

const HTML =
  '<!doctype html><html lang="en"><head><title>T</title></head><body><p>Body</p></body></html>';

function siteWith(robots: string | null): SiteResources {
  return {
    robotsTxt: robots === null ? { found: false, text: '' } : { found: true, text: robots },
    sitemap: { found: true, url: 'https://example.com/sitemap.xml', source: 'robots' },
    faviconFallback: true,
    llmsTxt: { found: true },
  };
}

function run(
  options: { robots?: string | null; url?: string; xRobots?: string } = {}
): CheckResult[] {
  const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' };
  if (options.xRobots !== undefined) headers['x-robots-tag'] = options.xRobots;

  return crawlChecks(
    buildContext({
      html: HTML,
      finalUrl: options.url ?? 'https://example.com/page',
      headers,
      site: siteWith(options.robots === undefined ? 'User-agent: *\nAllow: /' : options.robots),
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

describe('robots-txt verdict for the scanned URL', () => {
  test('an open robots.txt passes', () => {
    assert.equal(statusOf(run(), 'robots-txt'), 'pass');
  });

  test('a missing robots.txt is still a warning', () => {
    assert.equal(statusOf(run({ robots: null }), 'robots-txt'), 'warning');
  });

  test('a site wide disallow fails and says so', () => {
    const result = checkFor(run({ robots: 'User-agent: *\nDisallow: /' }), 'robots-txt');
    assert.equal(result.status, 'fail');
    assert.match(result.message, /entire site/);
  });

  test('Disallow: /* is recognised as a site wide block', () => {
    assert.equal(statusOf(run({ robots: 'User-agent: *\nDisallow: /*' }), 'robots-txt'), 'fail');
  });

  test('a directory rule fails only for URLs inside that directory', () => {
    const robots = 'User-agent: *\nDisallow: /blog/';
    const blocked = checkFor(run({ robots, url: 'https://example.com/blog/post' }), 'robots-txt');
    assert.equal(blocked.status, 'fail');
    assert.equal(blocked.value, 'Disallow: /blog/');
    assert.equal(statusOf(run({ robots, url: 'https://example.com/about' }), 'robots-txt'), 'pass');
  });

  test('a wildcard rule matches the scanned URL', () => {
    const robots = 'User-agent: *\nDisallow: /product/*';
    assert.equal(
      statusOf(run({ robots, url: 'https://example.com/product/1' }), 'robots-txt'),
      'fail'
    );
    assert.equal(
      statusOf(run({ robots, url: 'https://example.com/pricing' }), 'robots-txt'),
      'pass'
    );
  });

  test('the query string is part of the path that gets tested', () => {
    const robots = 'User-agent: *\nDisallow: /*?ref=';
    assert.equal(
      statusOf(run({ robots, url: 'https://example.com/page?ref=ads' }), 'robots-txt'),
      'fail'
    );
    assert.equal(statusOf(run({ robots, url: 'https://example.com/page' }), 'robots-txt'), 'pass');
  });

  test('an Allow re-opening one branch of a blocked site is a warning, not a failure', () => {
    const robots = 'User-agent: *\nDisallow: /\nAllow: /public';
    const result = checkFor(
      run({ robots, url: 'https://example.com/public/report' }),
      'robots-txt'
    );
    assert.equal(result.status, 'warning');
    assert.match(result.message, /rest of the site/);
  });

  test('two groups for the same agent are merged, so a later Disallow still counts', () => {
    // /admin appears only in the second group, so enforcing it proves the merge.
    const robots = 'User-agent: *\nDisallow: /tmp\n\nUser-agent: *\nDisallow: /admin';
    assert.equal(
      statusOf(run({ robots, url: 'https://example.com/admin/users' }), 'robots-txt'),
      'fail'
    );
  });

  test('an equally specific Allow beats a Disallow, per RFC 9309', () => {
    const robots = 'User-agent: *\nAllow: /\n\nUser-agent: *\nDisallow: /';
    assert.notEqual(statusOf(run({ robots }), 'robots-txt'), 'fail');
  });

  test('blocking AI crawlers on this URL is a warning while search crawlers are allowed', () => {
    const robots = [
      'User-agent: *',
      'Allow: /',
      '',
      'User-agent: Claude-User',
      'Disallow: /',
      '',
      'User-agent: PerplexityBot',
      'Disallow: /',
    ].join('\n');
    const result = checkFor(run({ robots }), 'robots-txt');
    assert.equal(result.status, 'warning');
    assert.match(result.message, /2 AI crawler/);
  });
});

describe('X-Robots-Tag header', () => {
  test('no header passes', () => {
    assert.equal(statusOf(run(), 'x-robots-tag'), 'pass');
  });

  test('none fails, the same as noindex', () => {
    assert.equal(statusOf(run({ xRobots: 'none' }), 'x-robots-tag'), 'fail');
  });

  test('a bot prefixed noindex fails', () => {
    assert.equal(statusOf(run({ xRobots: 'googlebot: noindex' }), 'x-robots-tag'), 'fail');
  });

  test('none inside a comma separated directive list fails', () => {
    assert.equal(statusOf(run({ xRobots: 'max-snippet:-1, none' }), 'x-robots-tag'), 'fail');
  });

  test('an unavailable_after date in the past fails', () => {
    const result = checkFor(run({ xRobots: 'unavailable_after: 2020-01-01' }), 'x-robots-tag');
    assert.equal(result.status, 'fail');
    assert.match(result.message, /unavailable_after/);
  });

  test('an unavailable_after date in the future passes', () => {
    assert.equal(
      statusOf(run({ xRobots: 'unavailable_after: 2099-01-01' }), 'x-robots-tag'),
      'pass'
    );
  });

  test('an unavailable_after followed by another directive is read correctly', () => {
    assert.equal(
      statusOf(run({ xRobots: 'unavailable_after: 2020-01-01, nosnippet' }), 'x-robots-tag'),
      'fail'
    );
    assert.equal(
      statusOf(run({ xRobots: 'unavailable_after: 2099-01-01, nosnippet' }), 'x-robots-tag'),
      'pass'
    );
  });

  test('an unparseable unavailable_after value is ignored rather than guessed', () => {
    assert.equal(
      statusOf(run({ xRobots: 'unavailable_after: sometime soon' }), 'x-robots-tag'),
      'pass'
    );
  });

  test('nofollow alone warns because indexing still works', () => {
    assert.equal(statusOf(run({ xRobots: 'nofollow' }), 'x-robots-tag'), 'warning');
  });

  test('directives that only shape the snippet pass', () => {
    assert.equal(
      statusOf(run({ xRobots: 'max-image-preview:large, max-snippet:-1' }), 'x-robots-tag'),
      'pass'
    );
    assert.equal(statusOf(run({ xRobots: 'all' }), 'x-robots-tag'), 'pass');
  });

  test('a bot prefixed value directive is not mistaken for a bare directive', () => {
    assert.equal(statusOf(run({ xRobots: 'googlebot: max-snippet:-1' }), 'x-robots-tag'), 'pass');
  });
});

describe('X-Robots-Tag without any response headers', () => {
  test('pasted HTML has no headers to read, so the check is not evaluated rather than passed', () => {
    const results = crawlChecks(
      buildContext({ html: HTML, finalUrl: 'https://example.com/page', headers: {} })
    );
    assert.equal(statusOf(results, 'x-robots-tag'), 'info');
  });
});

describe('hreflang values are validated', () => {
  function hreflang(links: string): CheckResult {
    const html = `<!doctype html><html lang="en"><head><title>T</title>${links}</head><body><p>Body</p></body></html>`;
    return checkFor(
      crawlChecks(buildContext({ html, finalUrl: 'https://example.com/page' })),
      'hreflang'
    );
  }

  test('a name and an underscore form are not language codes', () => {
    const result = hreflang(
      '<link rel="alternate" hreflang="english" href="/en"><link rel="alternate" hreflang="en_US" href="/us">' +
        '<link rel="alternate" hreflang="x-default" href="/">'
    );
    assert.equal(result.status, 'warning');
    assert.match(result.message, /"english", "en_US" are not valid language codes/);
  });

  test('an alternate with no href is reported', () => {
    const result = hreflang(
      '<link rel="alternate" hreflang="de"><link rel="alternate" hreflang="x-default" href="https://example.com/">'
    );
    assert.equal(result.status, 'warning');
    assert.match(result.message, /1 alternate\(s\) have no usable href/);
  });

  test('language, script and region forms with x-default pass', () => {
    const result = hreflang(
      '<link rel="alternate" hreflang="en-GB" href="/gb"><link rel="alternate" hreflang="zh-Hant-TW" href="/tw">' +
        '<link rel="alternate" hreflang="es-419" href="/latam"><link rel="alternate" hreflang="x-default" href="/">'
    );
    assert.equal(result.status, 'pass');
  });

  test('rel is matched as a token, in any case', () => {
    const result = hreflang('<link rel="Alternate" hreflang="fr" href="/fr">');
    assert.equal(result.status, 'warning');
    assert.match(result.message, /no x-default/);
  });
});

describe('a sitemap only counts once it has been read', () => {
  function sitemapCheck(sitemap: SiteResources['sitemap']): CheckResult {
    const site: SiteResources = { ...siteWith('User-agent: *\nAllow: /'), sitemap };
    return checkFor(
      crawlChecks(buildContext({ html: HTML, finalUrl: 'https://example.com/page', site })),
      'sitemap'
    );
  }
  const declared = 'https://example.com/sitemap-index.xml';

  test('a declared sitemap that was fetched and parsed passes', () => {
    const result = sitemapCheck({
      found: true,
      url: declared,
      source: 'robots',
      outcome: 'found',
      declared,
      declaredOutcome: 'found',
    });
    assert.equal(result.status, 'pass');
    assert.match(result.message, /could be read/);
  });

  test('a declared sitemap that is a 404 does not pass, even though robots.txt names it', () => {
    const result = sitemapCheck({
      found: false,
      source: 'none',
      outcome: 'absent',
      declared,
      declaredOutcome: 'absent',
    });
    assert.equal(result.status, 'fail');
    assert.equal(result.value, declared);
  });

  test('a dead declaration with a real /sitemap.xml is a warning that points at the fix', () => {
    const result = sitemapCheck({
      found: true,
      url: 'https://example.com/sitemap.xml',
      source: 'default',
      outcome: 'found',
      declared,
      declaredOutcome: 'absent',
    });
    assert.equal(result.status, 'warning');
    assert.match(result.message, /Point the Sitemap: line/);
  });

  test('a declared sitemap that could not be read is not evaluated', () => {
    const result = sitemapCheck({
      found: false,
      source: 'none',
      outcome: 'unavailable',
      declared,
      declaredOutcome: 'unavailable',
    });
    assert.equal(result.status, 'info');
  });

  test('an undeclared /sitemap.xml is still a warning, and no sitemap at all still fails', () => {
    assert.equal(
      sitemapCheck({
        found: true,
        url: 'https://example.com/sitemap.xml',
        source: 'default',
        outcome: 'found',
      }).status,
      'warning'
    );
    assert.equal(sitemapCheck({ found: false, source: 'none', outcome: 'absent' }).status, 'fail');
  });
});

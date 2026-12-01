import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  SeoScanner,
  robotsOutcome,
  sitemapOutcome,
  textFileOutcome,
  type ScannerDeps,
} from './seoScanner.js';
import type { SiteResources } from '../checks/context.js';
import type { FetchResult, ProbeResult } from './urlGuard.js';

const PAGE = `<!doctype html><html lang="en"><head><title>A page title of a sensible length here</title></head>
<body><h1>Heading</h1><p>${'word '.repeat(320)}</p></body></html>`;

const SITE: SiteResources = {
  robotsTxt: { found: true, text: 'User-agent: *\nAllow: /', outcome: 'found' },
  sitemap: { found: false, source: 'none', outcome: 'absent' },
  faviconFallback: false,
  llmsTxt: { found: false, outcome: 'absent' },
};

function found(text: string, contentType = 'text/plain'): ProbeResult {
  return { ok: true, outcome: 'found', text, contentType };
}

describe('robots.txt is recognised by its body, not its Content-Type (T11)', () => {
  test('a valid robots.txt served as text/html is read', () => {
    assert.equal(
      robotsOutcome(found('User-agent: *\nDisallow: /private', 'text/html; charset=utf-8')),
      'found'
    );
  });

  test('an HTML catch-all page in its place proves the file is absent', () => {
    assert.equal(
      robotsOutcome(found('<!doctype html><html><body>Not here</body></html>', 'text/html')),
      'absent'
    );
    assert.equal(
      robotsOutcome(found('<!-- app shell -->\n<html lang="en"><head></head></html>', 'text/html')),
      'absent'
    );
  });

  test('an empty robots.txt is a real file that allows everything', () => {
    assert.equal(robotsOutcome(found('')), 'found');
  });

  test('a failed probe keeps its own outcome', () => {
    assert.equal(robotsOutcome({ ok: false, outcome: 'unavailable' }), 'unavailable');
    assert.equal(robotsOutcome({ ok: false, outcome: 'absent' }), 'absent');
  });
});

describe('llms.txt and sitemap probes', () => {
  test('a Markdown llms.txt is found whatever its Content-Type', () => {
    assert.equal(textFileOutcome(found('# Site\n\n> Summary', 'text/html')), 'found');
    assert.equal(textFileOutcome(found('<!DOCTYPE html><html></html>', 'text/html')), 'absent');
  });

  test('an XML sitemap or sitemap index is found', () => {
    assert.equal(
      sitemapOutcome(
        found('<?xml version="1.0"?><urlset xmlns="x"></urlset>'),
        'https://a.test/s.xml'
      ),
      'found'
    );
    assert.equal(
      sitemapOutcome(found('<sitemapindex xmlns="x"></sitemapindex>'), 'https://a.test/s.xml'),
      'found'
    );
  });

  test('a gzipped sitemap is found without being inspected', () => {
    assert.equal(
      sitemapOutcome(found('\u001f\u008b binary', 'application/gzip'), 'https://a.test/s.xml.gz'),
      'found'
    );
  });

  test('a plain text sitemap of URLs is found', () => {
    assert.equal(
      sitemapOutcome(
        found('https://a.test/\nhttps://a.test/about\n'),
        'https://a.test/sitemap.txt'
      ),
      'found'
    );
  });

  test('an HTML page at the sitemap address is a soft 404', () => {
    assert.equal(
      sitemapOutcome(
        found('<!doctype html><html><body>Home</body></html>', 'text/html'),
        'https://a.test/sitemap.xml'
      ),
      'absent'
    );
  });
});

/** A scanner whose network steps are stubs that count their calls. */
function stubbedScanner(overrides: Partial<ScannerDeps> = {}) {
  const calls = { page: 0, site: 0 };
  const deps: ScannerDeps = {
    fetchPage: async (url): Promise<FetchResult> => {
      calls.page++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      const finalUrl = new URL(url.startsWith('http') ? url : `https://${url}`).href;
      return {
        html: PAGE,
        finalUrl,
        loadTime: 120,
        size: PAGE.length,
        statusCode: 200,
        headers: {},
        redirectChain: [finalUrl],
      };
    },
    fetchSite: async () => {
      calls.site++;
      return SITE;
    },
    ...overrides,
  };
  return { scanner: new SeoScanner(deps), calls };
}

describe('SeoScanner cache and sharing (T8, T24)', () => {
  beforeEach(() => SeoScanner.clearCache());

  test('a cache hit carries the URL this caller sent, not the first caller', async () => {
    const { scanner, calls } = stubbedScanner();
    const first = await scanner.scan('example.com');
    const second = await scanner.scan('https://example.com/');
    assert.equal(calls.page, 1, 'the second scan should come from the cache');
    assert.equal(first.url, 'example.com');
    assert.equal(first.cached, false);
    assert.equal(second.url, 'https://example.com/');
    assert.equal(second.cached, true);
  });

  test('mutating a returned report does not change what the next caller gets', async () => {
    const { scanner } = stubbedScanner();
    const first = await scanner.scan('example.com');
    first.checks.length = 0;
    first.details.redirectChain.push('https://evil.example/');
    const again = await scanner.scan('example.com');
    assert.equal(again.checks.length, 59);
    assert.deepEqual(again.details.redirectChain, ['https://example.com/']);
  });

  test('noCache fetches again and refreshes the cache', async () => {
    const { scanner, calls } = stubbedScanner();
    await scanner.scan('example.com');
    const fresh = await scanner.scan('example.com', { noCache: true });
    assert.equal(calls.page, 2);
    assert.equal(fresh.cached, false);
  });

  test('ten concurrent scans of one URL share a single upstream fetch', async () => {
    const { scanner, calls } = stubbedScanner();
    const reports = await Promise.all(
      Array.from({ length: 10 }, () => scanner.scan('https://example.com/'))
    );
    assert.equal(calls.page, 1);
    assert.equal(calls.site, 1);
    assert.equal(reports.length, 10);
    assert.ok(reports.every((r) => r.finalUrl === 'https://example.com/'));
  });

  test('the page fetch is handed the scan budget signal', async () => {
    let seen: AbortSignal | undefined;
    const { scanner } = stubbedScanner({
      fetchPage: async (url, options) => {
        seen = options.signal;
        const finalUrl = new URL(`https://${url}`).href;
        return {
          html: PAGE,
          finalUrl,
          loadTime: 1,
          size: 1,
          statusCode: 200,
          headers: {},
          redirectChain: [finalUrl],
        };
      },
    });
    await scanner.scan('example.com');
    assert.ok(seen instanceof AbortSignal);
    assert.equal(seen.aborted, false);
  });

  test('a failed scan is not cached, so the next attempt fetches again', async () => {
    let attempt = 0;
    const { scanner } = stubbedScanner({
      fetchPage: async (url) => {
        attempt++;
        if (attempt === 1) throw new Error('first attempt fails');
        const finalUrl = new URL(`https://${url}`).href;
        return {
          html: PAGE,
          finalUrl,
          loadTime: 1,
          size: 1,
          statusCode: 200,
          headers: {},
          redirectChain: [finalUrl],
        };
      },
    });
    await assert.rejects(scanner.scan('example.com'), /first attempt fails/);
    const report = await scanner.scan('example.com');
    assert.equal(report.cached, false);
    assert.equal(attempt, 2);
  });
});

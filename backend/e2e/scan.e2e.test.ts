import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/server.js';
import { SeoScanner } from '../src/services/seoScanner.js';
import { safeFetchPage, setHostResolverForTests } from '../src/services/urlGuard.js';
import { CHECK_DEFS } from '../src/checks/catalog.js';
import type { CheckStatus, SeoReport } from '../src/types/seo.js';
import {
  BLOG_POST,
  FIXTURE_ADDRESS,
  REFUSING_ADDRESS,
  RUSSIAN_TITLE,
  canServeFixtures,
  requestLog,
  startFixtureServers,
  type FixtureServers,
} from './fixtures.js';

/**
 * End-to-end scans: the real HTTP API, the real SSRF guard, real sockets and
 * real TLS, against the fixture web in fixtures.ts. Run through
 * `npm run test:e2e`, which makes a private network namespace where the
 * fixture address exists. Anywhere else this file skips itself.
 *
 * Every realistic page carries a verdict for all 59 checks, written by hand
 * from the markup, and the score is recomputed here from the catalog weights,
 * so a wrong verdict and a wrong sum both fail.
 */
const ready = await canServeFixtures();
const tls = Boolean(process.env.E2E_TLS_DIR);
const SKIP_REASON =
  'needs the e2e runner: npm run test:e2e --workspace=backend (Linux, network namespace)';

type Expected = Record<string, CheckStatus>;

/** Every check passes unless a page says otherwise; each table lists its exceptions. */
function expect(overrides: Expected): Expected {
  const ids = Object.keys(CHECK_DEFS);
  for (const id of Object.keys(overrides)) assert.ok(ids.includes(id), `unknown check id ${id}`);
  return Object.fromEntries(ids.map((id) => [id, overrides[id] ?? 'pass']));
}

/** The score the scanner should report, recomputed from the catalog weights. */
function expectedScore(statuses: Expected): number {
  let earned = 0;
  let possible = 0;
  for (const [id, status] of Object.entries(statuses)) {
    if (status === 'info') continue;
    const weight = CHECK_DEFS[id].weight;
    possible += weight;
    earned += weight * (status === 'pass' ? 1 : status === 'warning' ? 0.5 : 0);
  }
  return Math.round((earned / possible) * 100);
}

function assertVerdicts(report: SeoReport, expected: Expected): void {
  const wrong = report.checks
    .filter((check) => check.status !== expected[check.id])
    .map(
      (check) =>
        `${check.id}: got ${check.status}, expected ${expected[check.id]} (${check.message})`
    );
  assert.deepEqual(wrong, []);
  assert.equal(report.checks.length, 59);
  assert.equal(report.score, expectedScore(expected), 'score');
}

function checkOf(report: SeoReport, id: string) {
  const check = report.checks.find((c) => c.id === id);
  assert.ok(check, `no ${id} check`);
  return check;
}

/** Fixture hostnames resolve to the fixture address; a few names exist to fail. */
async function fixtureResolver(hostname: string) {
  if (hostname === 'private.fixture.test') return [{ address: '10.0.0.5', family: 4 }];
  if (hostname === 'refused.fixture.test') return [{ address: REFUSING_ADDRESS, family: 4 }];
  if (hostname.endsWith('.fixture.test') || hostname === 'mismatch.example') {
    return [{ address: FIXTURE_ADDRESS, family: 4 }];
  }
  throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' });
}

const BLOG_URL = 'https://blog.fixture.test/2026/11/how-to-brew-pour-over-coffee/';
const PRODUCT_URL = 'https://shop.fixture.test/products/ceramic-pour-over-dripper?variant=42';

/** A well built article with every site file published. Three checks have nothing to measure. */
const STANDARD = { hreflang: 'info', 'form-labels': 'info', 'iframe-title': 'info' } as const;

describe('end-to-end scans through the HTTP API', { skip: ready ? false : SKIP_REASON }, () => {
  let fixtures: FixtureServers;
  let server: Server;
  let base = '';

  const scan = async (url: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch(`${base}/api/scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, ...extra }),
    });
    return {
      status: res.status,
      body: (await res.json()) as { success: boolean; data: SeoReport; error: string },
    };
  };

  const report = async (url: string) => {
    const { status, body } = await scan(url, { noCache: true });
    assert.equal(status, 200, body.error);
    return body.data;
  };

  before(async () => {
    fixtures = await startFixtureServers();
    setHostResolverForTests(fixtureResolver);
    server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    setHostResolverForTests(null);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fixtures.close();
  });

  beforeEach(() => SeoScanner.clearCache());

  describe(
    'realistic pages, every verdict and the score',
    { skip: tls ? false : 'needs E2E_TLS_DIR' },
    () => {
      test('a WordPress post with a Yoast schema graph, gzip, and AI crawlers blocked by name', async () => {
        const data = await report(BLOG_URL);
        assertVerdicts(
          data,
          expect({
            'anchor-quality': 'warning', // "Read more →" in the post navigation
            'robots-txt': 'warning', // search crawlers allowed, five AI crawlers blocked
            hreflang: 'info',
            'render-blocking': 'warning', // two stylesheets and jQuery in the head
            'ai-crawler-access': 'fail',
            'answer-schema': 'warning',
          })
        );
        assert.equal(checkOf(data, 'compression').value, 'gzip');
        assert.ok(data.details.htmlBytes > 9000, 'htmlBytes is the decompressed size');
        assert.deepEqual(data.details.blockedAiCrawlers, [
          'GPTBot (ChatGPT)',
          'ClaudeBot (Claude)',
          'PerplexityBot',
          'Google-Extended (Gemini)',
          'CCBot (Common Crawl)',
        ]);
        assert.equal(checkOf(data, 'sitemap').value, 'https://blog.fixture.test/sitemap_index.xml');
      });

      test('a product page with JSON-LD, a variant URL, served uncompressed', async () => {
        const data = await report(PRODUCT_URL);
        assertVerdicts(
          data,
          expect({
            'canonical-self': 'warning', // ?variant=42 against a canonical without it
            'meta-keywords': 'warning',
            'twitter-title': 'warning',
            'twitter-description': 'warning',
            'twitter-image': 'warning',
            'anchor-quality': 'warning', // the icon-only cart link
            'robots-txt': 'warning', // Disallow: / for GPTBot only
            sitemap: 'warning', // /sitemap.xml exists but robots.txt does not name it
            hreflang: 'info',
            'mixed-content': 'fail',
            hsts: 'warning',
            compression: 'warning',
            'render-blocking': 'fail', // five stylesheets
            'image-dimensions': 'warning',
            'llms-txt': 'warning',
            'ai-crawler-access': 'warning',
            'author-eeat': 'warning', // a review author is not the page author
            'content-freshness': 'warning',
            citations: 'warning',
            'image-alt': 'warning',
            'heading-order': 'warning', // H2 to H4 in the reviews
            'form-labels': 'fail', // the quantity field
            'iframe-title': 'info',
          })
        );
        assert.match(checkOf(data, 'canonical-self').message, /query string differs/);
        assert.equal(checkOf(data, 'og-type').value, 'product');
        assert.match(checkOf(data, 'robots-txt').message, /blocks 1 AI crawler/);
        assert.equal(checkOf(data, 'favicon').value, '/favicon.ico');
      });

      test('a Chinese article with hreflang, measured by width and segmented into words', async () => {
        const data = await report('https://cjk.fixture.test/zh/pour-over-guide');
        assertVerdicts(
          data,
          expect({
            'llms-txt': 'warning',
            'answer-schema': 'warning',
            'form-labels': 'info',
            'iframe-title': 'info',
          })
        );
        assert.ok(data.details.wordCount >= 300, `wordCount ${data.details.wordCount}`);
        assert.match(checkOf(data, 'title').message, /as wide as/);
        assert.equal(checkOf(data, 'hreflang').value, 'zh-cn, en, x-default');
      });

      test('a page blocked from indexing by its X-Robots-Tag header alone', async () => {
        const data = await report('https://noindex.fixture.test/staging-preview');
        assertVerdicts(data, expect({ ...STANDARD, 'x-robots-tag': 'fail' }));
        assert.equal(checkOf(data, 'robots-meta').status, 'pass', 'the HTML itself is clean');
      });

      test('a three hop redirect chain is scored once, and timed on the final response only', async () => {
        const data = await report('http://redirect.fixture.test/start');
        assertVerdicts(data, expect({ ...STANDARD, redirects: 'warning' }));
        assert.deepEqual(data.details.redirectChain, [
          'http://redirect.fixture.test/start',
          'https://redirect.fixture.test/start',
          'https://redirect.fixture.test/landing',
          'https://redirect.fixture.test/landing/',
        ]);
        // Each hop waits 600 ms; the final page answers at once.
        assert.ok(
          data.details.loadTimeMs < 600,
          `final response took ${data.details.loadTimeMs}ms`
        );
      });
    }
  );

  test('a client rendered shell over plain HTTP', async () => {
    const data = await report('http://app.fixture.test/');
    assertVerdicts(
      data,
      expect({
        title: 'warning',
        description: 'fail',
        canonical: 'warning',
        'canonical-self': 'info',
        'og-title': 'fail',
        'og-description': 'fail',
        'og-image': 'fail',
        'og-image-absolute': 'info',
        'og-url': 'fail',
        'og-type': 'fail',
        'twitter-card': 'fail',
        'twitter-title': 'fail',
        'twitter-description': 'fail',
        'twitter-image': 'fail',
        h1: 'fail',
        'heading-structure': 'fail',
        'word-count': 'fail',
        'text-ratio': 'fail',
        'internal-links': 'fail',
        'anchor-quality': 'info',
        'robots-txt': 'warning',
        sitemap: 'fail',
        hreflang: 'info',
        https: 'fail',
        'mixed-content': 'info',
        hsts: 'info',
        'content-type-options': 'warning',
        compression: 'info', // under 1 KB, nothing to save
        favicon: 'warning', // none declared, and /favicon.ico is a real 404
        'structured-data': 'fail',
        'schema-core-types': 'fail',
        'render-blocking': 'warning',
        'image-dimensions': 'info',
        'llms-txt': 'warning',
        'answer-schema': 'warning',
        'author-eeat': 'warning',
        'content-freshness': 'warning',
        'concise-answer': 'info',
        'question-headings': 'info',
        'semantic-structure': 'fail',
        'extractable-blocks': 'warning',
        citations: 'warning',
        'image-alt': 'info',
        'heading-order': 'info',
        'form-labels': 'info',
        'table-headers': 'info',
        'iframe-title': 'info',
      })
    );
    assert.equal(data.details.wordCount, 0, 'the noscript fallback is not page content');
  });

  describe('encodings other than UTF-8', () => {
    test('a windows-1251 page with no charset in its header is decoded from its meta tag', async () => {
      const data = await report('http://legacy.fixture.test/ru/voronka');
      assert.equal(checkOf(data, 'title').value, RUSSIAN_TITLE);
      assert.equal(checkOf(data, 'h1').value, 'Как заваривать кофе в воронке');
      assert.equal(checkOf(data, 'word-count').status, 'pass');
      const charset = checkOf(data, 'charset');
      assert.equal(charset.status, 'warning');
      assert.match(charset.message, /windows-1251/);
    });

    test('a Shift_JIS page is decoded from its Content-Type header', async () => {
      const data = await report('http://legacy.fixture.test/ja/hand-drip');
      assert.equal(
        checkOf(data, 'title').value,
        'コーヒーの淹れ方：ハンドドリップの基本と手順を丁寧に解説'
      );
      assert.equal(checkOf(data, 'h1').value, 'ハンドドリップの基本');
      assert.match(checkOf(data, 'charset').message, /Shift_JIS/);
    });
  });

  describe('site file variants', { skip: tls ? false : 'needs E2E_TLS_DIR' }, () => {
    test('a robots.txt labelled text/html by a CDN is still read, and an HTML llms.txt is absent', async () => {
      const data = await report('https://cdn.fixture.test/');
      assert.equal(checkOf(data, 'robots-txt').status, 'warning');
      assert.equal(checkOf(data, 'robots-txt').value, 'ClaudeBot (Claude)');
      assert.equal(checkOf(data, 'ai-crawler-access').status, 'warning');
      assert.equal(checkOf(data, 'llms-txt').status, 'warning');
      assert.equal(checkOf(data, 'sitemap').status, 'fail');
    });

    test('site files answering 503, 429, 500 and 502 are not evaluated rather than missing', async () => {
      const data = await report('https://flaky.fixture.test/');
      for (const id of ['robots-txt', 'ai-crawler-access', 'llms-txt', 'sitemap', 'favicon']) {
        assert.equal(checkOf(data, id).status, 'info', `${id}: ${checkOf(data, id).message}`);
      }
    });

    test('a Sitemap: line pointing at a 404 falls back to /sitemap.xml and says so', async () => {
      const stale = checkOf(await report('https://stale.fixture.test/'), 'sitemap');
      assert.equal(stale.status, 'warning');
      assert.equal(stale.value, 'https://stale.fixture.test/sitemap-2019.xml');
      assert.equal(
        checkOf(await report('https://deadmap.fixture.test/'), 'sitemap').status,
        'fail'
      );
    });

    test('a robots.txt slower than the probe timeout is not evaluated', async () => {
      const data = await report('https://slowbots.fixture.test/');
      assert.equal(checkOf(data, 'robots-txt').status, 'info');
      assert.equal(
        checkOf(data, 'ai-crawler-access').status,
        'info',
        'a timeout is not permission'
      );
    });

    test('TLS is verified against the hostname, not the pinned address', async () => {
      const { status, body } = await scan('https://mismatch.example/');
      assert.equal(status, 502);
      assert.match(
        body.error,
        /TLS certificate could not be verified \(ERR_TLS_CERT_ALTNAME_INVALID\)/
      );
    });
  });

  describe('failures map to the documented status codes', () => {
    const cases: Array<[string, number, string | RegExp]> = [
      ['http://huge.fixture.test/', 502, 'Page is too large to scan (over 2 MB of HTML)'],
      [
        'http://files.fixture.test/report.pdf',
        502,
        'URL did not return an HTML page (content-type: application/pdf)',
      ],
      ['http://gone.fixture.test/', 502, 'Failed to fetch page: HTTP 404 Not Found'],
      ['http://loop.fixture.test/', 502, 'Too many redirects'],
      ['http://refused.fixture.test/', 502, 'The site refused the connection'],
      [
        'http://evil.fixture.test/',
        400,
        'Scanning private or reserved IP addresses is not allowed',
      ],
      ['http://private.fixture.test/', 400, 'Hostname resolves to a private or reserved address'],
      ['http://blog.fixture.test:8080/', 400, 'Only ports 80 and 443 can be scanned'],
      ['http://nope.example/', 400, 'Could not resolve hostname: nope.example'],
    ];
    for (const [url, status, message] of cases) {
      test(`${url} is a ${status}`, async () => {
        const result = await scan(url);
        assert.equal(result.status, status);
        if (typeof message === 'string') assert.equal(result.body.error, message);
        else assert.match(result.body.error, message);
      });
    }

    test('the redirect to a metadata address was refused before any request reached it', async () => {
      requestLog.length = 0;
      await scan('http://evil.fixture.test/');
      assert.deepEqual(requestLog, ['http://evil.fixture.test/']);
    });

    test('the scan budget signal aborts a page that never answers', async () => {
      const started = Date.now();
      await assert.rejects(
        safeFetchPage('http://hang.fixture.test/', { signal: AbortSignal.timeout(500) }),
        {
          name: 'TimeoutError',
        }
      );
      assert.ok(Date.now() - started < 3000);
    });
  });

  describe('cache, batch and paste', { skip: tls ? false : 'needs E2E_TLS_DIR' }, () => {
    test('a repeat scan is served from the cache with the caller’s own URL, and noCache refetches', async () => {
      const first = await scan(BLOG_URL);
      assert.equal(first.body.data.cached, false);
      requestLog.length = 0;
      const again = await scan('blog.fixture.test/2026/11/how-to-brew-pour-over-coffee/');
      assert.equal(again.body.data.cached, true);
      assert.equal(again.body.data.url, 'blog.fixture.test/2026/11/how-to-brew-pour-over-coffee/');
      assert.deepEqual(requestLog, [], 'a cached scan must not touch the site');
      const fresh = await scan(BLOG_URL, { noCache: true });
      assert.equal(fresh.body.data.cached, false);
      assert.ok(requestLog.length > 0);
    });

    test('a batch reports each page on its own, and a duplicate costs no extra fetch', async () => {
      requestLog.length = 0;
      const res = await fetch(`${base}/api/scan/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          urls: [BLOG_URL, PRODUCT_URL, 'http://gone.fixture.test/', BLOG_URL],
        }),
      });
      assert.equal(res.status, 200);
      const { data } = (await res.json()) as {
        data: { results: Array<{ ok: boolean; error?: string }>; scanned: number; failed: number };
      };
      assert.deepEqual(
        data.results.map((r) => r.ok),
        [true, true, false, true]
      );
      assert.equal(data.results[2].error, 'Failed to fetch page: HTTP 404 Not Found');
      assert.equal(data.scanned, 3);
      const blogFetches = requestLog.filter((url) => url === BLOG_URL).length;
      assert.equal(blogFetches, 1, 'the duplicate blog URL shared one fetch');
    });

    test('pasted markup is analysed with no request and no invented header verdicts', async () => {
      requestLog.length = 0;
      const res = await fetch(`${base}/api/analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000/preview', html: BLOG_POST }),
      });
      assert.equal(res.status, 200);
      const { data } = (await res.json()) as { data: SeoReport };
      assert.deepEqual(requestLog, [], 'analyze must not fetch anything');
      for (const id of [
        'robots-txt',
        'sitemap',
        'llms-txt',
        'ai-crawler-access',
        'response-time',
        'compression',
        'hsts',
        'content-type-options',
        'x-robots-tag',
      ]) {
        assert.equal(checkOf(data, id).status, 'info', id);
      }
      assert.equal(checkOf(data, 'https').status, 'fail', 'the URL given is plain http');
    });
  });
});

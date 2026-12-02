import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type express from 'express';
import {
  createApp,
  APP_VERSION,
  cacheControlFor,
  describeError,
  type AppOptions,
} from './server.js';
import { SeoScanner } from './services/seoScanner.js';
import { ServerBusyError } from './services/cache.js';
import { UnsafeUrlError, UpstreamError } from './services/urlGuard.js';
import { CHECK_DEFS } from './checks/catalog.js';
import type { SeoReport } from './types/seo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIST = path.resolve(__dirname, '../../frontend/dist');

/**
 * Builds an app with a specific environment and puts the previous values back,
 * so each scenario gets its own rate limit buckets and its own proxy setting.
 */
function appWithEnv(
  env: Record<string, string | undefined>,
  options: AppOptions = {}
): express.Express {
  const saved: Record<string, string | undefined> = {};
  const full = { NODE_ENV: undefined, TRUST_PROXY: undefined, CORS_ORIGIN: undefined, ...env };
  for (const [key, value] of Object.entries(full)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return createApp(options);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** A live server on an ephemeral port, so nothing ever binds 3001. */
class TestServer {
  private server?: ReturnType<express.Express['listen']>;
  base = '';

  async start(app: express.Express): Promise<void> {
    this.server = app.listen(0);
    await once(this.server, 'listening');
    const address = this.server.address() as AddressInfo;
    this.base = `http://127.0.0.1:${address.port}`;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    // fetch keeps sockets alive, so drop them or close() never resolves.
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  post(pathname: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(this.base + pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  get(pathname: string, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(this.base + pathname, { headers });
  }
}

describe('server routes', () => {
  const server = new TestServer();

  before(async () => {
    await server.start(appWithEnv({}));
  });
  after(async () => {
    await server.stop();
  });

  test('/health reports the running version', async () => {
    const res = await server.get('/health');
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; version: string; uptimeSeconds: number };
    assert.equal(body.status, 'healthy');
    assert.equal(body.version, APP_VERSION);
    assert.ok(Number.isInteger(body.uptimeSeconds));
  });

  test('/api/checks returns every catalog entry', async () => {
    const res = await server.get('/api/checks');
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      success: boolean;
      data: { checks: Array<{ id: string }>; total: number };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.total, Object.keys(CHECK_DEFS).length);
    assert.equal(body.data.checks.length, Object.keys(CHECK_DEFS).length);
  });

  test('an unknown route answers with the 404 JSON shape', async () => {
    const res = await server.get('/api/does-not-exist');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.deepEqual(await res.json(), { success: false, error: 'Route not found' });
  });

  test('POST /api/scan rejects a missing url', async () => {
    const res = await server.post('/api/scan', {});
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { success: false, error: 'URL is required' });
  });

  test('POST /api/scan rejects a blank url', async () => {
    const res = await server.post('/api/scan', { url: '   ' });
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, 'URL is required');
  });

  test('POST /api/scan rejects a non-http scheme without scanning', async () => {
    const res = await server.post('/api/scan', { url: 'file:///etc/passwd' });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { success: boolean; error: string };
    assert.equal(body.success, false);
    assert.ok(body.error.length > 0);
  });

  test('POST /api/scan/batch rejects an empty urls array', async () => {
    const res = await server.post('/api/scan/batch', { urls: [] });
    assert.equal(res.status, 400);
    assert.equal(
      ((await res.json()) as { error: string }).error,
      'Provide a urls array with at least one URL'
    );
  });

  test('POST /api/scan/batch rejects a missing urls array', async () => {
    const res = await server.post('/api/scan/batch', {});
    assert.equal(res.status, 400);
  });

  test('POST /api/scan/batch rejects more than ten urls', async () => {
    const urls = Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`);
    const res = await server.post('/api/scan/batch', { urls });
    assert.equal(res.status, 400);
    assert.equal(
      ((await res.json()) as { error: string }).error,
      'A batch can contain at most 10 URLs'
    );
  });

  test('POST /api/scan/batch rejects a list with no strings in it', async () => {
    const res = await server.post('/api/scan/batch', { urls: [1, 2, { url: 'x' }] });
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, 'No valid URLs supplied');
  });
});

/** A small but complete page, so the report has something real to score. */
function samplePage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Pricing that scales with your team</title>
<meta name="description" content="Simple pricing for teams of every size, billed monthly or yearly with no setup fee.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="https://example.com/pricing">
</head><body><h1>Pricing</h1><p>${'word '.repeat(400)}</p>
<img src="/chart.png" alt="Plan comparison" width="600" height="400"></body></html>`;
}

describe('POST /api/analyze', () => {
  const server = new TestServer();

  before(async () => {
    await server.start(appWithEnv({}));
  });
  after(async () => {
    await server.stop();
  });

  test('scores pasted markup without fetching anything', async () => {
    const res = await server.post('/api/analyze', {
      url: 'example.com/pricing',
      html: samplePage(),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { success: boolean; data: SeoReport };
    assert.equal(body.success, true);
    // The caller's raw input is echoed back, the way /api/scan echoes it.
    assert.equal(body.data.url, 'example.com/pricing');
    assert.equal(body.data.finalUrl, 'https://example.com/pricing');
    assert.equal(body.data.cached, false);
    assert.equal(body.data.checks.length, Object.keys(CHECK_DEFS).length);
    assert.ok(body.data.score > 0, `expected a real score, got ${body.data.score}`);
    const title = body.data.checks.find((check) => check.id === 'title');
    assert.equal(title?.status, 'pass');
  });

  test('site level files report as not evaluated, never as absent', async () => {
    const res = await server.post('/api/analyze', { url: 'example.com', html: samplePage() });
    assert.equal(res.status, 200);
    const { data } = (await res.json()) as { data: SeoReport };
    for (const id of ['robots-txt', 'sitemap', 'llms-txt', 'ai-crawler-access']) {
      const check = data.checks.find((entry) => entry.id === id);
      assert.equal(check?.status, 'info', `${id} should be info, got ${check?.status}`);
    }
    assert.deepEqual(data.details.blockedAiCrawlers, []);
  });

  test('timing is reported as unmeasured rather than as an instant response', async () => {
    const res = await server.post('/api/analyze', { url: 'example.com', html: samplePage() });
    const { data } = (await res.json()) as { data: SeoReport };
    assert.equal(data.details.loadTimeMs, 0);
    assert.equal(data.checks.find((check) => check.id === 'response-time')?.status, 'info');
  });

  test('accepts a host the fetching scanner has to refuse', async () => {
    // The whole point of pasting: localhost is unreachable and unsafe to fetch,
    // but the markup is right here.
    const res = await server.post('/api/analyze', {
      url: 'http://localhost:3000/dashboard',
      html: samplePage(),
    });
    assert.equal(res.status, 200);
    const { data } = (await res.json()) as { data: SeoReport };
    assert.equal(data.finalUrl, 'http://localhost:3000/dashboard');

    const refused = await server.post('/api/scan', { url: 'http://localhost:3000/dashboard' });
    assert.equal(refused.status, 400, 'the fetching route must still refuse localhost');
    await refused.arrayBuffer();
  });

  test('rejects a missing url', async () => {
    const res = await server.post('/api/analyze', { html: samplePage() });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { success: false, error: 'URL is required' });
  });

  test('rejects missing or blank html', async () => {
    for (const body of [{ url: 'example.com' }, { url: 'example.com', html: '   ' }]) {
      const res = await server.post('/api/analyze', body);
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { success: false, error: 'HTML is required' });
    }
  });

  test('rejects a non-http scheme', async () => {
    const res = await server.post('/api/analyze', {
      url: 'file:///etc/passwd',
      html: samplePage(),
    });
    assert.equal(res.status, 400);
    assert.equal(
      ((await res.json()) as { error: string }).error,
      'Only http and https URLs are supported'
    );
  });

  test('rejects a url with no hostname', async () => {
    const res = await server.post('/api/analyze', { url: '///', html: samplePage() });
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { success: boolean }).success, false);
  });

  test('html above 2 MB is a 413 naming the limit', async () => {
    const filler = 'x'.repeat(2 * 1024 * 1024 + 1);
    const res = await server.post('/api/analyze', {
      url: 'example.com',
      html: `<html><body>${filler}</body></html>`,
    });
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { success: false, error: 'HTML is larger than 2 MB' });
  });

  test('html just under 2 MB is accepted', async () => {
    // Proves the larger body parser is actually mounted on this route.
    const filler = 'word '.repeat(300_000); // 1.5 MB
    const res = await server.post('/api/analyze', {
      url: 'example.com',
      html: `<!doctype html><html lang="en"><head><title>Big but legal page</title></head><body><h1>Big</h1><p>${filler}</p></body></html>`,
    });
    assert.equal(res.status, 200);
    const { data } = (await res.json()) as { data: SeoReport };
    assert.ok(data.details.htmlBytes > 1024 * 1024);
  });

  test('the larger limit does not leak onto the other routes', async () => {
    const res = await server.post('/api/scan', { url: 'x'.repeat(20_000) });
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { success: false, error: 'Request body too large' });
  });

  test('malformed JSON on this route is still a 400', async () => {
    const res = await server.post('/api/analyze', '{oops');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { success: false, error: 'Malformed JSON body' });
  });
});

describe('request body errors', () => {
  const server = new TestServer();

  before(async () => {
    await server.start(appWithEnv({}));
  });
  after(async () => {
    await server.stop();
  });

  test('malformed JSON is a 400, not a 500', async () => {
    const res = await server.post('/api/scan', '{oops');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { success: false, error: 'Malformed JSON body' });
  });

  test('an oversized body is a 413, not a 500', async () => {
    const res = await server.post('/api/scan', { url: 'x'.repeat(20_000) });
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { success: false, error: 'Request body too large' });
  });
});

describe('rate limiting and forged client addresses', () => {
  test('a forged X-Forwarded-For does not reset the bucket by default', async () => {
    const server = new TestServer();
    await server.start(appWithEnv({}));
    try {
      const statuses: number[] = [];
      let retryAfter: string | null = null;
      for (let i = 0; i < 11; i += 1) {
        // Body fails validation, so nothing is scanned, but the limiter still counts.
        const res = await server.post(
          '/api/scan/batch',
          { urls: [] },
          {
            'x-forwarded-for': `203.0.113.${i + 1}`,
          }
        );
        statuses.push(res.status);
        retryAfter = res.headers.get('retry-after');
        await res.arrayBuffer();
      }
      assert.deepEqual(statuses.slice(0, 10), Array(10).fill(400));
      assert.equal(statuses[10], 429);
      assert.ok(retryAfter && Number(retryAfter) > 0, `expected a Retry-After, got ${retryAfter}`);
    } finally {
      await server.stop();
    }
  });

  test('TRUST_PROXY=1 makes the forwarded address the bucket key', async () => {
    const server = new TestServer();
    await server.start(appWithEnv({ TRUST_PROXY: '1' }));
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        const res = await server.post(
          '/api/scan/batch',
          { urls: [] },
          {
            'x-forwarded-for': `203.0.113.${i + 1}`,
          }
        );
        statuses.push(res.status);
        await res.arrayBuffer();
      }
      assert.deepEqual(statuses, Array(11).fill(400));
    } finally {
      await server.stop();
    }
  });
});

describe('cross-origin access', () => {
  test('a cross-origin preflight gets no allow-origin header by default', async () => {
    const server = new TestServer();
    await server.start(appWithEnv({}));
    try {
      const res = await fetch(server.base + '/api/scan', {
        method: 'OPTIONS',
        headers: {
          origin: 'https://evil.example',
          'access-control-request-method': 'POST',
        },
      });
      await res.arrayBuffer();
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    } finally {
      await server.stop();
    }
  });

  test('a simple cross-origin POST gets no allow-origin header either', async () => {
    const server = new TestServer();
    await server.start(appWithEnv({}));
    try {
      const res = await server.post('/api/scan', {}, { origin: 'https://evil.example' });
      await res.arrayBuffer();
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    } finally {
      await server.stop();
    }
  });

  test('CORS_ORIGIN opts a named origin back in', async () => {
    const server = new TestServer();
    await server.start(appWithEnv({ CORS_ORIGIN: 'https://app.example,https://alt.example' }));
    try {
      const allowed = await server.post('/api/scan', {}, { origin: 'https://app.example' });
      await allowed.arrayBuffer();
      assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example');

      const denied = await server.post('/api/scan', {}, { origin: 'https://evil.example' });
      await denied.arrayBuffer();
      assert.equal(denied.headers.get('access-control-allow-origin'), null);
    } finally {
      await server.stop();
    }
  });
});

describe('static frontend and the SPA fallback', () => {
  const server = new TestServer();
  const distBuilt = fs.existsSync(path.join(FRONTEND_DIST, 'index.html'));

  before(async () => {
    await server.start(appWithEnv({ NODE_ENV: 'production' }));
  });
  after(async () => {
    await server.stop();
  });

  test('the SPA fallback never shadows /api', async () => {
    for (const pathname of ['/api', '/api/', '/api/nope', '/api/scan']) {
      const res = await server.get(pathname, { accept: 'text/html' });
      assert.equal(res.status, 404, `${pathname} should not return the SPA shell`);
      assert.match(
        res.headers.get('content-type') ?? '',
        /application\/json/,
        `${pathname} should stay JSON`
      );
      assert.deepEqual(await res.json(), { success: false, error: 'Route not found' });
    }
  });

  test('a missing asset stays a 404 instead of becoming index.html', async () => {
    const res = await server.get('/assets/nope.js', { accept: '*/*' });
    assert.equal(res.status, 404);
    assert.doesNotMatch(res.headers.get('content-type') ?? '', /text\/html/);
    await res.arrayBuffer();
  });

  test(
    'a page navigation gets the SPA shell with a no-cache header',
    { skip: !distBuilt },
    async () => {
      const res = await server.get('/some/deep/route', { accept: 'text/html' });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      await res.arrayBuffer();
    }
  );

  test('hashed assets are served immutable', { skip: !distBuilt }, async () => {
    const assets = fs.readdirSync(path.join(FRONTEND_DIST, 'assets'));
    assert.ok(assets.length > 0, 'expected built assets to test against');
    const res = await server.get(`/assets/${assets[0]}`, { accept: '*/*' });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') ?? '', /immutable/);
    await res.arrayBuffer();
  });
});

describe('version and static caching', () => {
  test('/health reports the version in backend/package.json', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')) as {
      version: string;
    };
    assert.equal(APP_VERSION, pkg.version);
    const root = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')
    ) as {
      version: string;
    };
    assert.equal(root.version, pkg.version, 'the root and backend package versions should agree');
  });

  test('hashed assets are immutable on POSIX and on Windows paths alike', () => {
    assert.match(cacheControlFor('/app/frontend/dist/assets/index-abc123.js'), /immutable/);
    assert.match(cacheControlFor('C:\\app\\frontend\\dist\\assets\\index-abc123.js'), /immutable/);
    assert.equal(cacheControlFor('/app/frontend/dist/index.html'), 'no-cache');
    assert.equal(cacheControlFor('C:\\app\\frontend\\dist\\robots.txt'), 'no-cache');
  });
});

describe('error classification', () => {
  test('each failure class gets its own status and a message written here', () => {
    const connectionRefused = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNREFUSED' },
    });
    const badCertificate = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'CERT_HAS_EXPIRED' },
    });
    const reset = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'UND_ERR_SOCKET' },
    });
    const cases: Array<[unknown, number, string | RegExp]> = [
      [
        new UnsafeUrlError('Only ports 80 and 443 can be scanned'),
        400,
        'Only ports 80 and 443 can be scanned',
      ],
      [new ServerBusyError(), 503, /busy/],
      [
        new UpstreamError('Failed to fetch page: HTTP 404 Not Found'),
        502,
        'Failed to fetch page: HTTP 404 Not Found',
      ],
      [
        new DOMException('The operation timed out.', 'TimeoutError'),
        504,
        'The site took too long to respond',
      ],
      [connectionRefused, 502, 'The site refused the connection'],
      [badCertificate, 502, /TLS certificate could not be verified \(CERT_HAS_EXPIRED\)/],
      [reset, 502, 'Could not connect to the site'],
      [new RangeError('Maximum call stack size exceeded'), 500, 'The scan failed unexpectedly'],
    ];
    for (const [error, status, message] of cases) {
      const described = describeError(error);
      assert.equal(described.status, status, String(error));
      if (typeof message === 'string') assert.equal(described.message, message);
      else assert.match(described.message, message);
    }
  });
});

/** A scanner that never touches the network and reports what it was asked to do. */
class FakeScanner extends SeoScanner {
  calls: string[] = [];
  running = 0;
  peak = 0;
  constructor(private readonly behaviour: (url: string) => Promise<SeoReport>) {
    super();
  }
  override async scan(url: string): Promise<SeoReport> {
    this.calls.push(url);
    this.running++;
    this.peak = Math.max(this.peak, this.running);
    try {
      return await this.behaviour(url);
    } finally {
      this.running--;
    }
  }
}

describe('scan routes under load and failure', () => {
  test('a full scan queue is a 503 with Retry-After, not a hung socket', async () => {
    const server = new TestServer();
    const scanner = new FakeScanner(async () => {
      throw new ServerBusyError();
    });
    await server.start(appWithEnv({}, { scanner }));
    try {
      const res = await server.post('/api/scan', { url: 'example.com' });
      assert.equal(res.status, 503);
      assert.ok(Number(res.headers.get('retry-after')) > 0);
      assert.match(((await res.json()) as { error: string }).error, /busy/);
    } finally {
      await server.stop();
    }
  });

  test('an unexpected failure is a 500 that leaks no internal detail', async () => {
    const server = new TestServer();
    const scanner = new FakeScanner(async () => {
      throw new Error('ENOENT: /srv/secret/path.json');
    });
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    await server.start(appWithEnv({}, { scanner }));
    try {
      const res = await server.post('/api/scan', { url: 'example.com' });
      assert.equal(res.status, 500);
      const body = (await res.json()) as { error: string };
      assert.equal(body.error, 'The scan failed unexpectedly');
      assert.doesNotMatch(JSON.stringify(body), /secret/);
      assert.equal(errors.length, 1, 'the detail belongs in the server log');
    } finally {
      console.error = original;
      await server.stop();
    }
  });

  test('a batch never holds more than two scan slots at once', async () => {
    const server = new TestServer();
    const scanner = new FakeScanner(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new UpstreamError('Failed to fetch page: HTTP 500 Internal Server Error');
    });
    await server.start(appWithEnv({}, { scanner }));
    try {
      const urls = Array.from({ length: 10 }, (_, i) => `https://example.com/${i}`);
      const res = await server.post('/api/scan/batch', { urls });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { data: { failed: number } };
      assert.equal(body.data.failed, 10);
      assert.equal(scanner.calls.length, 10);
      assert.ok(scanner.peak <= 2, `a single batch held ${scanner.peak} slots`);
    } finally {
      await server.stop();
    }
  });

  test('a batch of ten identical URLs fetches the page once and answers ten times', async () => {
    SeoScanner.clearCache();
    let fetches = 0;
    const html = `<!doctype html><html lang="en"><head><title>Same page every time it is fetched</title></head><body><h1>Same</h1></body></html>`;
    const scanner = new SeoScanner({
      fetchPage: async (url) => {
        fetches++;
        await new Promise((resolve) => setTimeout(resolve, 20));
        const finalUrl = new URL(url.startsWith('http') ? url : `https://${url}`).href;
        return {
          html,
          finalUrl,
          loadTime: 50,
          size: html.length,
          statusCode: 200,
          headers: {},
          redirectChain: [finalUrl],
        };
      },
      fetchSite: async () => ({
        robotsTxt: { found: false, text: '', outcome: 'absent' },
        sitemap: { found: false, source: 'none', outcome: 'absent' },
        faviconFallback: false,
        llmsTxt: { found: false, outcome: 'absent' },
      }),
    });
    const server = new TestServer();
    await server.start(appWithEnv({}, { scanner }));
    try {
      const res = await server.post('/api/scan/batch', {
        urls: Array(10).fill('https://dup.example/'),
      });
      const body = (await res.json()) as {
        data: { results: Array<{ ok: boolean }>; scanned: number };
      };
      assert.equal(body.data.results.length, 10);
      assert.equal(body.data.scanned, 10);
      assert.equal(fetches, 1);
    } finally {
      await server.stop();
      SeoScanner.clearCache();
    }
  });
});

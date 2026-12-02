import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import type { Options as RateLimitOptions, RateLimitInfo } from 'express-rate-limit';
import { SeoScanner, analyzePage } from './services/seoScanner.js';
import { normalizeUrl, UnsafeUrlError, UpstreamError } from './services/urlGuard.js';
import { Semaphore, ServerBusyError } from './services/cache.js';
import { EMPTY_SITE_RESOURCES } from './checks/context.js';
import { CATEGORY_LABELS, CHECK_DEFS } from './checks/catalog.js';
import type { BatchScanItem } from './types/seo.js';
import { APP_VERSION } from './version.js';

export { APP_VERSION };

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MAX_BATCH_URLS = 10;
/**
 * Scan slots one batch may hold at once. The scanner has four, so a batch can
 * never take every slot and leave single scans queueing behind it.
 */
const BATCH_CONCURRENCY = 2;
/** Seconds a client is told to wait after a 503 from a full scan queue. */
const BUSY_RETRY_AFTER_SECONDS = 10;
const FRONTEND_DIST = path.resolve(__dirname, '../../frontend/dist');

/** Ceiling on pasted markup, matching the byte cap on a fetched page. */
const MAX_PASTED_HTML_BYTES = 2 * 1024 * 1024;
/**
 * Raw body ceiling for /api/analyze. JSON escaping inflates markup, so this
 * sits above MAX_PASTED_HTML_BYTES; the HTML itself is measured separately and
 * gets a message that names the real limit.
 */
const ANALYZE_BODY_LIMIT = '4mb';
/** Every other route takes small JSON, so it keeps the tight limit. */
const DEFAULT_BODY_LIMIT = '16kb';
const ANALYZE_PATH = '/api/analyze';

/**
 * How many reverse proxy hops to trust for the client IP. Trusting a hop that
 * is not there lets any caller forge X-Forwarded-For and hand itself a fresh
 * rate limit bucket, so this stays off unless the deployment sets it.
 */
function trustProxySetting(): number | false {
  const raw = (process.env.TRUST_PROXY ?? '').trim().toLowerCase();
  if (!raw || raw === 'false' || raw === '0') return false;
  if (raw === 'true') return 1;
  const hops = Number(raw);
  if (Number.isInteger(hops) && hops > 0) return hops;
  console.warn(`Ignoring TRUST_PROXY="${raw}": expected a hop count such as 1.`);
  return false;
}

/**
 * Allowed cross-origin callers. The SPA is served from this same origin in both
 * supported deployments, so the default is to allow no cross-origin caller at
 * all rather than turn every visitor's browser into a scanning proxy.
 */
function corsOrigins(): string[] | false {
  const raw = process.env.CORS_ORIGIN;
  if (!raw) return false;
  const origins = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return origins.length > 0 ? origins : false;
}

/**
 * Rate limit responses carry Retry-After alongside the RateLimit-* headers so a
 * plain HTTP client has something conventional to back off on.
 */
function sendRateLimited(
  req: express.Request,
  res: express.Response,
  _next: express.NextFunction,
  options: RateLimitOptions
): void {
  const info = (req as express.Request & { rateLimit?: RateLimitInfo }).rateLimit;
  const msLeft = info?.resetTime ? info.resetTime.getTime() - Date.now() : options.windowMs;
  res.setHeader('Retry-After', String(Math.max(1, Math.ceil(msLeft / 1000))));
  res.status(options.statusCode).json(options.message);
}

/** TLS failures worth naming, because the site owner can act on them. */
const CERTIFICATE_ERROR = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/i;

/**
 * undici reports every connection level failure as TypeError("fetch failed")
 * with the real reason in `cause`. The reason is collapsed to a few fixed
 * sentences so the response never echoes library internals.
 */
function describeConnectionFailure(error: TypeError): { status: number; message: string } {
  const cause = (error as TypeError & { cause?: { code?: string } }).cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  if (code === 'ECONNREFUSED') return { status: 502, message: 'The site refused the connection' };
  if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return { status: 504, message: 'The site took too long to respond' };
  }
  if (CERTIFICATE_ERROR.test(code)) {
    return { status: 502, message: `The site's TLS certificate could not be verified (${code})` };
  }
  return { status: 502, message: 'Could not connect to the site' };
}

/**
 * Status codes say whose problem a failure is: 400 the request, 502 and 504 the
 * target site, 503 this server's queue, 500 a bug here. Only messages this code
 * wrote itself reach the caller; anything unexpected is logged and summarised.
 */
export function describeError(error: unknown): { status: number; message: string } {
  if (error instanceof UnsafeUrlError) return { status: 400, message: error.message };
  if (error instanceof ServerBusyError) return { status: 503, message: error.message };
  if (error instanceof UpstreamError) return { status: 502, message: error.message };
  if (
    error instanceof DOMException &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return { status: 504, message: 'The site took too long to respond' };
  }
  if (error instanceof TypeError && error.message === 'fetch failed')
    return describeConnectionFailure(error);
  return { status: 500, message: 'The scan failed unexpectedly' };
}

/** One line about an upstream failure, including its cause, for the server log only. */
function describeCause(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as Error & { cause?: unknown }).cause;
  const detail =
    cause instanceof Error ? `${cause.name}: ${cause.message}` : cause ? String(cause) : '';
  return detail ? `${error.message} (${detail})` : error.message;
}

/**
 * The URL a pasted document was served from. Nothing is fetched here, so the
 * checks that keep the scanner off private networks have nothing to protect
 * against, and refusing `http://localhost:3000/` would remove the main reason
 * to paste markup in the first place. normalizeUrl still runs first, so a
 * public URL is normalised exactly the way /api/scan normalises it and gets the
 * same wording on genuinely bad input. Only the reachability rules are relaxed:
 * the scheme, the credential rule and a real hostname are still required.
 */
function parsePastedUrl(input: string): URL {
  try {
    return normalizeUrl(input);
  } catch (error) {
    if (!(error instanceof UnsafeUrlError)) throw error;
    const trimmed = input.trim();
    const scheme = trimmed.match(/^([a-z][a-z0-9+-]*):/i);
    if (scheme && !/^https?$/i.test(scheme[1])) throw error;
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    } catch {
      throw error;
    }
    if (url.username || url.password) throw error;
    if (!url.hostname) throw error;
    return url;
  }
}

/** Body parser rejections carry their own status; turn them into plain prose. */
function describeBodyError(err: Error & { type?: string }): string | null {
  if (err.type === 'entity.parse.failed') return 'Malformed JSON body';
  if (err.type === 'entity.too.large') return 'Request body too large';
  if (err.type === 'encoding.unsupported') return 'Unsupported content encoding';
  return null;
}

/**
 * Cache policy for a built frontend file. Hashed asset filenames can be cached
 * hard; the HTML shell and the root files cannot. The separator class keeps
 * this working on Windows paths too.
 */
export function cacheControlFor(filePath: string): string {
  return /[\\/]assets[\\/]/.test(filePath) ? 'public, max-age=31536000, immutable' : 'no-cache';
}

export interface AppOptions {
  /** The scanner behind /api/scan and /api/scan/batch. Tests pass one with stubbed fetches. */
  scanner?: SeoScanner;
}

/**
 * Builds the configured app without opening a socket, so tests can mount it on
 * an ephemeral port. Every environment variable is read here rather than at
 * module scope so a test can build an app per scenario.
 */
export function createApp(options: AppOptions = {}): express.Express {
  const app = express();
  const scanner = options.scanner ?? new SeoScanner();
  const isProduction = process.env.NODE_ENV === 'production';
  const startedAt = Date.now();

  app.set('trust proxy', trustProxySetting());
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
        },
      },
    })
  );
  app.use(compression());
  app.use(cors({ origin: corsOrigins() }));
  // Pasted markup is the one body that is legitimately large, so it gets its own
  // parser. Everything else keeps the tight limit.
  const smallJson = express.json({ limit: DEFAULT_BODY_LIMIT });
  const analyzeJson = express.json({ limit: ANALYZE_BODY_LIMIT });
  app.use((req, res, next) =>
    (req.path === ANALYZE_PATH ? analyzeJson : smallJson)(req, res, next)
  );

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests from this IP, please try again later.' },
    handler: sendRateLimited,
  });
  const scanLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Scan limit reached. Please wait a few minutes and try again.',
    },
    handler: sendRateLimited,
  });
  const batchLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Batch scan limit reached. Please wait a few minutes and try again.',
    },
    handler: sendRateLimited,
  });

  app.use('/api/', apiLimiter);

  app.get('/health', (req, res) => {
    res.json({
      status: 'healthy',
      version: APP_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
    });
  });

  /** Public catalog of every check, so the UI and API users can document them. */
  app.get('/api/checks', (req, res) => {
    res.json({
      success: true,
      data: {
        categories: CATEGORY_LABELS,
        checks: Object.entries(CHECK_DEFS).map(([id, def]) => ({ id, ...def })),
        total: Object.keys(CHECK_DEFS).length,
      },
    });
  });

  app.post('/api/scan', scanLimiter, async (req: express.Request, res: express.Response) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) {
      return res.status(400).json({ success: false, error: 'URL is required' });
    }

    try {
      normalizeUrl(url);
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error instanceof UnsafeUrlError ? error.message : 'Invalid URL',
      });
    }

    try {
      const report = await scanner.scan(url, { noCache: req.body?.noCache === true });
      res.json({ success: true, data: report });
    } catch (error) {
      const { status, message } = describeError(error);
      if (status === 500) console.error(`Scan error for ${url}:`, error);
      else if (status >= 500)
        console.warn(`Scan of ${url} failed (${status}):`, describeCause(error));
      if (status === 503) res.setHeader('Retry-After', String(BUSY_RETRY_AFTER_SECONDS));
      res.status(status).json({ success: false, error: message });
    }
  });

  /**
   * Run every check against markup the caller already has. Nothing is fetched,
   * so this reaches pages the scanner cannot: localhost, a staging host behind a
   * VPN, a page that needs a login, or a site that blocks scanners. It takes no
   * scan slot for the same reason. robots.txt, the sitemap and llms.txt are left
   * as unavailable rather than absent, so those checks report "not evaluated"
   * instead of claiming files are missing that were never looked for.
   */
  app.post(ANALYZE_PATH, scanLimiter, (req: express.Request, res: express.Response) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const html = typeof req.body?.html === 'string' ? req.body.html : '';
    if (!url) {
      return res.status(400).json({ success: false, error: 'URL is required' });
    }
    if (!html.trim()) {
      return res.status(400).json({ success: false, error: 'HTML is required' });
    }

    const htmlBytes = Buffer.byteLength(html, 'utf8');
    if (htmlBytes > MAX_PASTED_HTML_BYTES) {
      return res.status(413).json({
        success: false,
        error: `HTML is larger than ${MAX_PASTED_HTML_BYTES / (1024 * 1024)} MB`,
      });
    }

    let pageUrl: URL;
    try {
      pageUrl = parsePastedUrl(url);
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error instanceof UnsafeUrlError ? error.message : 'Invalid URL',
      });
    }

    try {
      const report = analyzePage({
        html,
        finalUrl: pageUrl.href,
        htmlBytes,
        site: EMPTY_SITE_RESOURCES,
      });
      // Match /api/scan, which echoes the URL the caller actually sent.
      report.url = url;
      res.json({ success: true, data: report });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to analyze the HTML';
      console.error(`Analyze error for ${pageUrl.href}:`, message);
      res.status(500).json({ success: false, error: 'Could not analyze that HTML' });
    }
  });

  app.post('/api/scan/batch', batchLimiter, async (req: express.Request, res: express.Response) => {
    const raw = req.body?.urls;
    if (!Array.isArray(raw) || raw.length === 0) {
      return res
        .status(400)
        .json({ success: false, error: 'Provide a urls array with at least one URL' });
    }
    if (raw.length > MAX_BATCH_URLS) {
      return res
        .status(400)
        .json({ success: false, error: `A batch can contain at most ${MAX_BATCH_URLS} URLs` });
    }

    const urls = raw
      .filter((u: unknown): u is string => typeof u === 'string')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      return res.status(400).json({ success: false, error: 'No valid URLs supplied' });
    }

    // A lane of its own: the batch runs at most two scans at a time, so the
    // other scan slots stay free for everybody else.
    const lane = new Semaphore(BATCH_CONCURRENCY);
    const results: BatchScanItem[] = await Promise.all(
      urls.map(async (url): Promise<BatchScanItem> => {
        try {
          normalizeUrl(url);
          const report = await lane.run(() => scanner.scan(url));
          return { url, ok: true, report };
        } catch (error) {
          const { status, message } = describeError(error);
          if (status === 500) console.error(`Batch scan error for ${url}:`, error);
          return { url, ok: false, error: message };
        }
      })
    );

    res.json({
      success: true,
      data: {
        results,
        scanned: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
      },
    });
  });

  // In production the backend also serves the built frontend so the whole app
  // runs as a single service.
  if (isProduction) {
    app.use(
      express.static(FRONTEND_DIST, {
        setHeaders: (res, filePath) => res.setHeader('Cache-Control', cacheControlFor(filePath)),
      })
    );
    app.get(/^\/(?!api(?:\/|$)).*/, (req, res, next) => {
      // Only a page navigation gets the SPA shell. A missing asset must stay a
      // 404 so the browser does not cache index.html under a hashed filename,
      // and /api keeps its JSON contract.
      const accept = req.headers.accept ?? '';
      const isNavigation =
        req.headers['sec-fetch-mode'] === 'navigate' || accept.includes('text/html');
      if (!isNavigation || path.extname(req.path)) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
    });
  }

  app.use((req, res) => {
    res.status(404).json({ success: false, error: 'Route not found' });
  });

  app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    const raw = err as Error & { status?: number; statusCode?: number; type?: string };
    const status = Number(raw.status ?? raw.statusCode) || 500;
    if (status >= 500) console.error('Server error:', err);
    const clientMessage =
      describeBodyError(raw) ?? (status >= 500 ? 'Internal server error' : err.message);
    res.status(status).json({
      success: false,
      error: clientMessage,
      message: !isProduction && status >= 500 ? err.message : undefined,
    });
  });

  return app;
}

/** Opens the socket and wires drain handling. Port 0 picks a free port. */
export function startServer(port = Number(process.env.PORT) || 3001) {
  const server = createApp().listen(port, () => {
    const bound = server.address();
    const actual = typeof bound === 'object' && bound ? bound.port : port;
    console.log(
      `SEO Readiness Checker v${APP_VERSION} running on port ${actual} (${process.env.NODE_ENV || 'development'})`
    );
  });

  // Let the platform's rolling deploys drain connections cleanly.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 10_000).unref();
    });
  }

  return server;
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry === fileURLToPath(import.meta.url)) {
  startServer();
}

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { SeoScanner } from './services/seoScanner.js';
import { normalizeUrl, UnsafeUrlError } from './services/urlGuard.js';
import { CATEGORY_LABELS, CHECK_DEFS } from './checks/catalog.js';
import type { BatchScanItem } from './types/seo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const APP_VERSION = '2.0.0';
const MAX_BATCH_URLS = 10;

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const isProduction = process.env.NODE_ENV === 'production';
const startedAt = Date.now();

// Behind a reverse proxy the client IP arrives in X-Forwarded-For; without
// this, rate limiting would throttle the proxy itself.
app.set('trust proxy', 1);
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
app.use(cors());
app.use(express.json({ limit: '16kb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests from this IP, please try again later.' },
});
const scanLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Scan limit reached. Please wait a few minutes and try again.' },
});
const batchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Batch scan limit reached. Please wait a few minutes and try again.' },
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

function describeError(error: unknown): { status: number; message: string } {
  if (error instanceof UnsafeUrlError) return { status: 400, message: error.message };
  const message = error instanceof Error ? error.message : 'Failed to scan URL';
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return { status: 504, message: 'The site took too long to respond' };
  }
  // Upstream fetch failures are the target site's problem, not ours.
  return { status: 502, message };
}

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
    const scanner = new SeoScanner();
    const report = await scanner.scan(url, { noCache: req.body?.noCache === true });
    res.json({ success: true, data: report });
  } catch (error) {
    const { status, message } = describeError(error);
    if (status >= 500) console.error(`Scan error for ${url}:`, message);
    res.status(status).json({ success: false, error: message });
  }
});

app.post('/api/scan/batch', batchLimiter, async (req: express.Request, res: express.Response) => {
  const raw = req.body?.urls;
  if (!Array.isArray(raw) || raw.length === 0) {
    return res.status(400).json({ success: false, error: 'Provide a urls array with at least one URL' });
  }
  if (raw.length > MAX_BATCH_URLS) {
    return res
      .status(400)
      .json({ success: false, error: `A batch can contain at most ${MAX_BATCH_URLS} URLs` });
  }

  const urls = raw.filter((u: unknown): u is string => typeof u === 'string').map((u) => u.trim()).filter(Boolean);
  if (urls.length === 0) {
    return res.status(400).json({ success: false, error: 'No valid URLs supplied' });
  }

  const scanner = new SeoScanner();
  const results: BatchScanItem[] = await Promise.all(
    urls.map(async (url): Promise<BatchScanItem> => {
      try {
        normalizeUrl(url);
        const report = await scanner.scan(url);
        return { url, ok: true, report };
      } catch (error) {
        return { url, ok: false, error: describeError(error).message };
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
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  app.use(
    express.static(frontendDist, {
      setHeaders: (res, filePath) => {
        // Hashed asset filenames can be cached hard; the HTML shell cannot.
        if (/\/assets\//.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Route not found' });
});

app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal server error',
    message: !isProduction ? err.message : undefined,
  });
});

const server = app.listen(PORT, () => {
  console.log(
    `SEO Readiness Checker v${APP_VERSION} running on port ${PORT} (${process.env.NODE_ENV || 'development'})`
  );
});

// Let the platform's rolling deploys drain connections cleanly.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

export { app };

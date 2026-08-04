import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { SeoScanner } from './services/seoScanner.js';
import { normalizeUrl, UnsafeUrlError } from './services/urlGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const isProduction = process.env.NODE_ENV === 'production';

// Behind a reverse proxy (Render/Railway/Fly) the client IP arrives in
// X-Forwarded-For; without this, rate limiting would throttle the proxy itself.
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10kb' }));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests from this IP, please try again later.' },
});
app.use('/api/', limiter);

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.post('/api/scan', async (req: express.Request, res: express.Response) => {
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!url) {
    return res.status(400).json({ success: false, error: 'URL is required' });
  }

  try {
    normalizeUrl(url); // reject invalid/unsafe input before doing any work
  } catch (error) {
    return res.status(400).json({
      success: false,
      error: error instanceof UnsafeUrlError ? error.message : 'Invalid URL',
    });
  }

  try {
    const scanner = new SeoScanner();
    const report = await scanner.scan(url);
    res.json({ success: true, data: report });
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      return res.status(400).json({ success: false, error: error.message });
    }
    const message = error instanceof Error ? error.message : 'Failed to scan URL';
    console.error(`Scan error for ${url}:`, message);
    // Upstream fetch failures are the target site's fault, not ours — 502
    res.status(502).json({ success: false, error: message });
  }
});

// In production the backend also serves the built frontend so the whole app
// runs as a single service.
if (isProduction) {
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  app.use(express.static(frontendDist));
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use(
  (err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Server error:', err);
    res.status(500).json({
      error: 'Internal server error',
      message: !isProduction ? err.message : undefined,
    });
  }
);

const server = app.listen(PORT, () => {
  console.log(`SEO Readiness Checker running on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
});

// Let the platform's rolling deploys drain connections cleanly
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

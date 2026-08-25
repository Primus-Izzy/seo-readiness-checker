# SEO Readiness Checker

Check your website's SEO health in seconds.

Enter any public URL and get a weighted report across meta tags, content,
crawlability, technical setup, performance, accessibility, and AI search
readiness, with the fixes ordered by how much each one moves the score.

React 18, TypeScript, Vite, and TailwindCSS on the front. Express and Cheerio on
the back. It deploys as a single Node service.

## What makes it different

Most free checkers stop at meta tags. This one also answers whether an AI answer
engine can find, parse, trust, and quote the page: whether `/llms.txt` exists,
which AI crawlers robots.txt blocks by name, whether the page carries answer
schema, author attribution, and dates, whether it opens with a quotable answer,
and whether its structure gives a model anything worth lifting.

It also reads response headers, so it catches an `X-Robots-Tag: noindex` that
keeps a perfectly built page out of the index.

## Features

- **Weighted scoring.** Every check carries a weight from 1 to 5. A missing
  title costs five times a missing favicon. Checks that do not apply are marked
  informational and excluded from the maths rather than counted as failures.
- **Category scores.** The overall number breaks down into eight categories so
  it points somewhere.
- **Prioritised fixes.** Ordered by the points each fix actually recovers, so a
  warning on a heavy check outranks a failure on a trivial one. Each comes with
  specific remediation text.
- **Batch scanning.** Up to 10 URLs in one run, with a comparison table and CSV
  export.
- **Fix guide.** Every check the scanner runs, searchable and filterable by
  category and impact, generated from the same catalog the scanner uses.
- **Exports.** CSV, JSON, and print to PDF.
- **Shareable results.** Every report has a link that re-runs the scan.
- **Scan history.** Stored in your own browser, with score movement since the
  last scan of the same site. Nothing is persisted server side.
- **Dark mode**, keyboard accessible controls, and a print stylesheet.

## Checks

The scanner runs 59 checks. `GET /api/checks` returns the full catalog with
weights and remediation text; the Fix Guide tab renders the same data.

| Category | Covers |
| --- | --- |
| Meta & Indexing | Title, description, viewport, canonical and its target, robots meta, language, charset, duplicate tags, obsolete tags |
| Content | H1, heading structure, word count, text to HTML ratio, internal linking, anchor text quality |
| Crawlability | robots.txt, XML sitemap, `X-Robots-Tag` header, hreflang |
| Technical | HTTPS, mixed content, HSTS, MIME sniffing, compression, redirect chain, favicon, JSON-LD validity, core schema types |
| AI Search (GEO/AEO) | llms.txt, AI crawler access, answer schema, author and publisher signals, freshness, direct answer opening, question headings, semantic landmarks, extractable blocks, outbound citations |
| Social Sharing | Open Graph and Twitter Card tags, absolute image URLs |
| Performance | Response time, HTML size, render blocking resources, DOM size, image dimensions |
| Accessibility | Image alt text, heading order, form labels, table headers, iframe titles |

### Scoring

Pass scores 1, warning scores 0.5, failure scores 0, each multiplied by the
check's weight. Informational checks are excluded.

| Score | Rating |
| --- | --- |
| 85 to 100 | Good. Minor improvements available. |
| 70 to 84 | Fair. A few specific fixes will push you up. |
| 50 to 69 | Needs work. Most issues are straightforward. |
| 0 to 49 | Start here. Foundational items are missing. |

## Security

The scanner fetches URLs on behalf of anonymous users, so the backend enforces:

- **SSRF protection.** Hostnames are resolved before any request, and private,
  loopback, link-local, CGNAT, and cloud metadata ranges are refused, on the
  original URL and on every redirect hop.
- **Timeouts and size caps.** Page fetches abort after 15 seconds and stop
  reading after 5 MB. Auxiliary probes use 6 seconds and 200 KB.
- **Concurrency limit.** At most four scans run at once.
- **Caching.** Results are cached for five minutes per URL, so repeated scans do
  not hammer the target.
- **Rate limiting.** 60 scans and 10 batch scans per IP per 15 minutes.
- **Content Security Policy**, HSTS-friendly headers via Helmet, and no
  `x-powered-by`.

## Installation

Requires Node.js 20 or newer.

```bash
npm install
```

### Development

```bash
npm run dev
```

The API runs on http://localhost:3001 and the Vite dev server on
http://localhost:3000, which proxies `/api` to the backend.

### Production

```bash
npm run build
```

```bash
npm start
```

With `NODE_ENV=production` the backend serves the built frontend, so the whole
app runs on one port. On Windows PowerShell: `$env:NODE_ENV='production'; npm start`.

Set `VITE_SITE_URL` in [frontend/.env](frontend/.env) to your own domain before
building, since it fills in the canonical, Open Graph, and sitemap URLs.

## API

No key required. All endpoints return `{ success, data }` or `{ success, error }`.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/scan` | Scan one URL. Body: `{ "url": "example.com", "noCache": false }` |
| `POST /api/scan/batch` | Scan up to 10 URLs. Body: `{ "urls": [...] }` |
| `GET /api/checks` | The catalog of every check, with weights and fixes |
| `GET /health` | Version, uptime, and status |

```bash
curl -X POST http://localhost:3001/api/scan -H "Content-Type: application/json" -d '{"url":"example.com"}'
```

Status codes say whose problem a failure is: 400 for a URL rejected before any
request went out, 502 when the target site fails, 504 on timeout, 429 on rate
limit.

## Testing

```bash
npm test
```

## Deployment

Deploys as a single Node web service.

**Render:** push to GitHub, then choose New → Blueprint and select the repo.
[render.yaml](render.yaml) configures the build, start command, health check,
and environment.

**Docker:** a multi-stage [Dockerfile](Dockerfile) is included.

```bash
docker build -t seo-readiness-checker .
```

Both options serve the frontend and API from one origin, so there is no CORS or
API URL configuration to do.

## Project structure

```
backend/src/
  checks/          One module per category, plus the check catalog and parsers
  services/        Fetching, SSRF guard, scoring, caching, orchestration
  types/           Shared report types
frontend/src/
  components/      UI, one file per surface
  lib/             API client, export, browser-side history
  types/           Report types mirrored from the backend
```

## Known limits

The scanner reads server-rendered HTML and does not execute JavaScript, so a
single page application will report a low word count. That is what a crawler
sees too, which is useful information, but it is not the same as what a user
sees. It analyses one page per scan rather than crawling a whole site.

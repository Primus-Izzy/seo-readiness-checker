# SEO Readiness Checker

[![CI](https://github.com/Primus-Izzy/seo-readiness-checker/actions/workflows/ci.yml/badge.svg)](https://github.com/Primus-Izzy/seo-readiness-checker/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Enter a URL and get a weighted SEO report: 59 checks across meta tags, content,
crawlability, technical setup, AI search readiness, social sharing, performance
and accessibility, with the fixes ordered by how many points each one gives back.

It also answers whether AI answer engines can find, read and quote the page:
whether `/llms.txt` exists, which AI crawlers robots.txt blocks by name, whether
the page carries answer schema, an author and dates, and whether it opens with a
quotable answer. And it reads response headers, so it catches an
`X-Robots-Tag: noindex` that keeps an otherwise perfect page out of the index.

React 18, Vite and Tailwind on the front; Express, Cheerio and undici on the
back. It runs as a single Node service with no database.

![A report for a blog post, scoring 94](docs/screenshots/report.png)

| Dark theme | On a phone | Batch scan | Fix guide |
| --- | --- | --- | --- |
| ![Report in the dark theme](docs/screenshots/report-dark.png) | ![Report on a 390 px phone](docs/screenshots/report-mobile.png) | ![Batch results for four pages](docs/screenshots/batch.png) | ![The searchable fix guide](docs/screenshots/fix-guide.png) |

## Features

- **Weighted scoring.** Every check has a weight from 1 to 5, so a missing title
  costs five times a missing favicon. Checks that do not apply, or that could
  not be measured, are informational and left out of the score.
- **Category scores.** The overall score breaks down into eight categories. A
  category with nothing to measure shows `n/a` (`null` in the API), not 0.
- **Do these first.** The six fixes worth the most points, grouped by where the
  change goes, each with copy-paste markup where a snippet can fix it, and a
  checkbox to tick it off. Ticks are kept in your browser.
- **Paste mode.** Paste HTML and the URL it came from, and every check runs with
  no network request. It works for localhost, staging behind a VPN, pages behind
  a login, and sites that turn scanners away.
- **Batch scans.** Up to 10 URLs in one run, with an average, the spread of
  scores, failures shared by every page, and a CSV export.
- **Fix guide.** Every check, searchable and filterable by impact, generated
  from the same catalog the scanner uses.
- **Exports and sharing.** CSV, JSON and print to PDF (every category prints
  open). Copy link gives a URL that runs the scan again.
- **History.** Recent scans are kept in your browser, one row per page, with the
  score movement since the last scan of that page.
- **Dark mode**, keyboard navigation with a skip link, screen reader
  announcements, and text that clears WCAG AA contrast in both themes and in
  print.

## Quick start

Requires Node.js 22 or newer (Node 20 reached end of life in April 2026).

```bash
npm ci
npm run dev
```

Open http://localhost:3000. The Vite dev server proxies `/api` to the API on
port 3001.

To run the production build on one port:

```bash
npm run build
NODE_ENV=production npm start
```

Open http://localhost:3001. On Windows PowerShell:
`$env:NODE_ENV='production'; npm start`.

## The checks

`backend/src/checks/catalog.ts` is the single source of truth for every check's
id, label, category, weight and fix. `GET /api/checks` returns it, and the Fix
Guide renders it.

| Category | Checks | Covers |
| --- | --- | --- |
| Meta & Indexing | 10 | Title, a single title tag, description, viewport, canonical and its target, robots meta, language, charset, meta keywords |
| Content | 6 | H1, heading structure, word count (CJK and Thai aware), text to HTML ratio, internal links, anchor text |
| Crawlability | 4 | robots.txt and whether it blocks the scanned URL, an XML sitemap that can actually be read, the `X-Robots-Tag` header, hreflang |
| Technical | 9 | HTTPS, mixed content, HSTS, MIME sniffing, compression, redirect chain, favicon, JSON-LD validity, core schema types |
| AI Search (GEO/AEO) | 10 | llms.txt, AI crawler access, answer schema, author and publisher, freshness, direct answer opening, question headings, landmarks, lists and tables, outbound citations |
| Social Sharing | 10 | Open Graph title, description, image, image URL, url and type, and the four Twitter Card tags |
| Performance | 5 | Response time, HTML size, render blocking resources, DOM size, image dimensions |
| Accessibility | 5 | Image alt text, heading order, form labels, table headers, iframe titles |

### Scoring

A pass earns 1, a warning 0.5 and a failure 0, each multiplied by the check's
weight. The score is the share of the available weight earned, with
informational checks excluded from both sides.

| Score | Rating |
| --- | --- |
| 85 to 100 | Good. Minor improvements available. |
| 70 to 84 | Fair. A few specific fixes will push you up. |
| 50 to 69 | Needs Work. Most issues are straightforward. |
| 0 to 49 | Start Here. Foundational items are missing. |

### When a file cannot be read

Each scan probes `robots.txt`, `llms.txt` and `favicon.ico`, then the sitemap
robots.txt names (or `/sitemap.xml`). A probe ends one of three ways: the file
was read, the server answered 404 or 410 so it really is absent, or the answer
is unknown (a timeout, a 429, a 5xx or a network error). An unknown is never
reported as a missing file: a robots.txt that times out gives "AI crawler access
is unknown", not a pass. Files are recognised by their content, so a robots.txt
a CDN labels `text/html` still counts, while an HTML page served in its place
does not.

## Configuration

The backend reads the process environment; nothing loads a `.env` file for it.

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `PORT` | backend | `3001` | Port to listen on. Render sets it for you. |
| `NODE_ENV` | backend | `development` | `production` also serves `frontend/dist`, so the app and API share one origin. |
| `TRUST_PROXY` | backend | off | How many reverse proxy hops to trust for the client IP. Leave it off unless a proxy really sits in front: trusting a hop that is not there lets any caller forge `X-Forwarded-For` and reset its rate limit. `render.yaml` sets `1`. |
| `CORS_ORIGIN` | backend | none | Comma separated origins allowed to call the API from a browser. The app is same-origin, so none are needed. |
| `VITE_SITE_URL` | frontend build | `https://seo-readiness-checker.onrender.com` | Your public URL. It fills the canonical, Open Graph and JSON-LD URLs in `index.html` and the URLs in `robots.txt` and `sitemap.xml`. A trailing slash is ignored. Set it before building; the default lives in [frontend/.env](frontend/.env). |

## API

No key is needed. Every `/api` route answers `{ "success": true, "data": ... }`
or `{ "success": false, "error": "..." }`. `GET /health` answers a plain object so
an uptime probe does not need to know the envelope.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/scan` | Scan one URL. Body: `{ "url": "example.com", "noCache": false }` |
| `POST /api/analyze` | Run every check on HTML you send, with no network request. Body: `{ "url": "http://localhost:3000/", "html": "<!doctype html>..." }` |
| `POST /api/scan/batch` | Scan up to 10 URLs. Body: `{ "urls": ["example.com", "example.com/pricing"] }` |
| `GET /api/checks` | The catalog: every check with its category, weight and fix |
| `GET /health` | `{ status, version, uptimeSeconds, timestamp }` |

```bash
curl -X POST http://localhost:3001/api/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"example.com"}'
```

A batch answers 200 once the request itself is valid; each entry has its own
`ok` flag and error, so one bad URL does not fail the rest. Status codes say
whose problem a failure is:

| Code | Meaning |
| --- | --- |
| 400 | The request or the URL was refused: no URL, a private address, a port other than 80 or 443, an unsupported scheme, or a redirect that leads to one of those. |
| 413 | Request body too large: over 16 KB, or HTML over 2 MB on `/api/analyze`. |
| 429 | A rate limit was reached. `Retry-After` says when to try again. |
| 502 | The target site failed: an error status, a non-HTML response, a page over 2 MB, too many redirects, or a connection that failed (the message says which). |
| 503 | Every scan slot is busy. `Retry-After` says when to try again. |
| 504 | The target took too long: one hop over 15 seconds or the whole scan over 30. |
| 500 | A fault in the scanner itself, logged on the server. |
| 404 | No such route, as JSON. |

## Limits

- **Rate limits**, per IP every 15 minutes: 200 requests across `/api`, 60 calls
  to `/api/scan` and `/api/analyze` combined, and 10 batches. Counters live in
  memory, per instance, and reset when the process restarts.
- **No JavaScript.** The scanner reads the HTML the server sends, the way a
  crawler first sees it. A client-rendered page reports a near-empty body; use
  Paste mode with the rendered HTML from your browser's developer tools to
  check what users see.
- **One page per scan.** There is no site crawl. Batch takes up to 10 URLs.
- **Public hosts on ports 80 and 443 only.** Private networks, localhost and
  other ports are refused on purpose. Paste mode covers them.
- **The scanner's own vantage point.** Pages behind a login or a bot filter, or
  that answer differently by country, are seen as the scanner's server sees
  them.
- **Proxies, not field data.** Response time is one server side fetch of the
  final response, and the performance checks read the markup. None of them is a
  Core Web Vital.
- **Size and time caps.** Pages over 2 MB are refused. Each fetch hop times out
  after 15 seconds and a whole scan after 30.
- **Free hosting sleeps.** On Render's free plan the service spins down when
  idle, so the first request after a quiet spell takes longer.

## Security

The scanner fetches URLs for anonymous callers, so the backend:

- resolves each hostname once (with a 3 second limit), refuses loopback,
  private, link-local, CGNAT, multicast and cloud metadata ranges in IPv4 and
  IPv6 (including mapped, NAT64, 6to4, Teredo, unique local and site-local
  forms), and pins the connection to the address it checked, so DNS rebinding
  cannot swap it. TLS still verifies the certificate against the hostname.
  Every redirect hop is checked the same way.
- fetches only ports 80 and 443, so it cannot be used as a port scanner, and
  collapses connection errors into a few fixed messages.
- caps page size (2 MB), probe size (200 KB, or 500 KB for robots.txt, as
  Google reads), report values and messages (500 characters each) and the
  schema types listed.
- runs at most four scans at once. A batch uses at most two. Up to 16 more
  scans wait up to 20 seconds; beyond that the caller gets a 503. Identical
  scans running at the same time share one fetch, and reports are cached for
  five minutes (200 entries, 40 MB) and never written to disk.
- keeps analysis linear in the size of the page. Crafted markup that once held
  the event loop for over a minute now costs about as much as any other page of
  its size, and pages over 2 MB are refused before any parsing.
- refuses cross-origin browser calls unless `CORS_ORIGIN` allows them, ignores
  forwarded addresses unless `TRUST_PROXY` is set, limits request bodies, and
  sends a Content Security Policy and other Helmet headers.

Found a hole? Please report it privately; see [SECURITY.md](SECURITY.md).

## Deployment

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Primus-Izzy/seo-readiness-checker)

**Render.** The button, or New > Blueprint in the Render dashboard, creates the
service from [render.yaml](render.yaml): a free Node web service that builds
with `npm ci --include=dev && npm run build`, starts with `npm start`, checks
`/health`, and sets `NODE_ENV=production`, `TRUST_PROXY=1` and Node 22.
`--include=dev` matters because `NODE_ENV=production` also applies to the build,
and the TypeScript and Vite tooling are devDependencies. If you deploy under
another domain, set `VITE_SITE_URL` in the service's environment so the
canonical URL, robots.txt and sitemap point at it.

**Docker.**

```bash
docker build -t seo-readiness-checker .
docker run -p 3001:3001 seo-readiness-checker
```

The multi-stage [Dockerfile](Dockerfile) builds on Node 22 and runs the
production server as an unprivileged user with only runtime dependencies.
Runtime settings such as `TRUST_PROXY` go in `-e` flags on `docker run`.
`VITE_SITE_URL` is baked into the bundle at build time from `frontend/.env`, so
edit that file before `docker build` to use another domain.

Both serve the app and the API from one origin, so there is no CORS or API URL
to configure.

## Development

```bash
npm run lint          # ESLint, zero warnings allowed
npm test              # type-check, then the backend and frontend suites
npm run test:e2e      # end-to-end scans of a fixture web (Linux, see CONTRIBUTING.md)
npm run build         # TypeScript and the production bundle
npm run format:check  # Prettier
```

The end-to-end suite serves realistic pages (a WordPress post, a product page,
a client-rendered shell, a Chinese article, redirect chains, odd robots.txt and
sitemap setups, non UTF-8 encodings) from a private network namespace and scans
them through the real API, SSRF guard and TLS, checking every verdict and the
score. [CONTRIBUTING.md](CONTRIBUTING.md) explains it, and how to add a check.

### Troubleshooting

- **"Hostname is not a public domain"** or **"resolves to a private or reserved
  address"**: the SSRF guard refusing localhost, `.local` names, bare hostnames
  and private addresses. Use Paste mode for those pages.
- **"Only ports 80 and 443 can be scanned"**: by design. Paste mode works for
  any port.
- **"robots.txt could not be read"**: the probe timed out or the server answered
  429 or 5xx. Those checks become informational rather than guessing.
- **A low word count on a page you know has content**: the page renders its text
  with JavaScript. See Limits.
- **Port 3001 in use**: `PORT=4000 npm start`.

## Project layout

```
backend/src/
  checks/      one module per category, the catalog, robots.txt parsing
  services/    SSRF-safe fetching, the scanner, scoring, cache and queue
  server.ts    routes, rate limits, static hosting
backend/e2e/   fixture web and end-to-end scans
frontend/src/
  components/  one file per screen or panel
  lib/         API client, exports, history, fix snippets
docs/
  design.md    the design system and why it looks the way it does
  history/     planning and audit notes from development, describing the code as it was then
  screenshots/ the images above
mockups/       static HTML design explorations from early on
```

`mockups/` holds 21 static HTML mockups and a brand guideline from the early
design work. Open `mockups/index.html` in a browser to browse them. Several
show ideas that were never built, such as team workspaces, white labelling,
Search Console integration and Lighthouse scores, so treat them as sketches,
not documentation of the product.

## License

[MIT](LICENSE)

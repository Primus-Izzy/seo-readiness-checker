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
  it points somewhere. A category where every check turned out informational
  reports `n/a` rather than zero.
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
  last scan of the same page. The server keeps finished reports in memory for
  five minutes and writes nothing to disk.
- **Dark mode**, keyboard accessible controls, and a print stylesheet.

## Checks

The scanner runs 59 checks. `backend/src/checks/catalog.ts` is the single source
of truth for every id, label, category, weight, and fix. `GET /api/checks`
returns that catalog; the Fix Guide tab renders the same data.

| Category | Checks | Covers |
| --- | --- | --- |
| Meta & Indexing | 10 | Title, single title tag, description, viewport, canonical and its target, robots meta, language, charset, meta keywords |
| Content | 6 | H1, heading structure, word count, text to HTML ratio, internal linking, anchor text quality |
| Crawlability | 4 | robots.txt and whether it blocks the scanned path, XML sitemap, `X-Robots-Tag` header, hreflang |
| Technical | 9 | HTTPS, mixed content, HSTS, MIME sniffing, compression, redirect chain, favicon, JSON-LD validity, core schema types |
| AI Search (GEO/AEO) | 10 | llms.txt, AI crawler access, answer schema, author and E-E-A-T signals, freshness, direct answer opening, question headings, semantic landmarks, extractable blocks, outbound citations |
| Social Sharing | 10 | Open Graph title, description, image, absolute image URL, url and type, plus the four Twitter Card tags |
| Performance | 5 | Response time, HTML size, render blocking resources, DOM size, image dimensions |
| Accessibility | 5 | Image alt text, heading order, form labels, table headers, iframe titles |

### Scoring

Pass scores 1, warning scores 0.5, failure scores 0, each multiplied by the
check's weight. The score is the percentage of the available weight earned.
Informational checks are excluded from both sides of that fraction.

| Score | Rating |
| --- | --- |
| 85 to 100 | Good. Minor improvements available. |
| 70 to 84 | Fair. A few specific fixes will push you up. |
| 50 to 69 | Needs work. Most issues are straightforward. |
| 0 to 49 | Start here. Foundational items are missing. |

### When a file cannot be read

The scanner probes `robots.txt`, `llms.txt`, and `favicon.ico` on every scan,
plus `/sitemap.xml` when robots.txt does not name a sitemap of its own. Each
probe reports one of three outcomes. The file was read, the server answered 404
or 410 so the file really is absent, or the probe failed and the answer is
unknown. A timeout, a 429, a 5xx, and a network error all land in that last
group.

Checks never read an unknown as an absence. A robots.txt that times out gives
you an informational "robots.txt could not be read, so AI crawler access is
unknown" rather than a passing `ai-crawler-access` and a higher score, which is
what the opposite behaviour produced: a slow robots.txt made the score go up and
flipped the flagship AI check to the opposite of the truth between two scans of
the same URL.

## Security

The scanner fetches URLs on behalf of anonymous users, so the backend enforces:

- **SSRF protection with a pinned connection.** The hostname is resolved once,
  checked, and the socket is then pinned to that exact address through an undici
  dispatcher, so a name that answers with a public address for the check and a
  private one for the connection cannot reach the private one. TLS still
  verifies the certificate against the original hostname. Every redirect hop
  goes through the same resolve, check, and pin. Loopback, private, link-local,
  CGNAT, multicast, and cloud metadata ranges are refused, in IPv4 and in IPv6,
  including IPv4-mapped, NAT64, 6to4, Teredo, unique local, and site-local
  forms. The resolution itself is capped at 3 seconds.
- **Ports 80 and 443 only.** Any other port is refused before a request leaves
  the process. An anonymous endpoint that fetches arbitrary host and port pairs
  and reports how they answered is a port scanner, whatever else it also is.
- **Timeouts.** Each hop of the page fetch aborts after 15 seconds, and the
  whole scan, page plus every probe, aborts after 30 seconds. Probes get 6
  seconds each.
- **Size caps.** A page over 2 MB is refused rather than truncated. Probes read
  200 KB, except robots.txt which reads 500 KB, the same amount Google reads. A
  truncated robots.txt drops its partial last line so half a directive cannot
  parse as a whole one. Every check value in the report is capped at 500
  characters, so a page full of long strings cannot inflate the report.
- **Concurrency limit.** At most four scans run at once. Identical scans running
  at the same time share one upstream fetch.
- **Caching.** Reports are cached for five minutes per canonical URL, up to 200
  entries and 40 MB, evicting least recently used first, so repeated scans do
  not hammer the target.
- **Rate limiting.** Per IP per 15 minutes: 200 requests across all of `/api`,
  60 single scans, and 10 batch scans. A 429 carries `Retry-After` alongside the
  `RateLimit-*` headers.
- **Request body limit.** 16 KB. A larger body returns 413, malformed JSON
  returns 400.
- **Closed by default.** Cross-origin requests are refused unless `CORS_ORIGIN`
  names an origin, and forwarded client addresses are ignored unless
  `TRUST_PROXY` says how many proxy hops are real.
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

## Configuration

The backend reads its settings from the process environment. Nothing loads a
`.env` file for it, so set these in your shell or on the platform.

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `PORT` | backend | `3001` | Port to listen on. |
| `NODE_ENV` | backend | `development` | `production` also serves `frontend/dist` from the same origin. |
| `TRUST_PROXY` | backend | off | Number of reverse proxy hops to trust for the client IP. Leave it off unless a proxy really is in front, because trusting a hop that is not there lets any caller forge `X-Forwarded-For` and hand itself a fresh rate limit bucket. `render.yaml` sets it to `1`. |
| `CORS_ORIGIN` | backend | none | Comma separated list of origins allowed to call the API from a browser. The SPA is same-origin in both supported deployments, so the default allows none. |
| `VITE_SITE_URL` | frontend build | value in [frontend/.env](frontend/.env) | Fills the canonical, Open Graph, `robots.txt`, and `sitemap.xml` URLs. Set it to your own domain before building. |

`VITE_SITE_URL` is substituted into `index.html` by Vite and into
`dist/robots.txt` and `dist/sitemap.xml` by a small plugin in
`frontend/vite.config.ts`, because files under `public/` are otherwise copied
byte for byte. The build fails if the variable is empty rather than shipping a
sitemap that points at somebody else's domain.

## API

No key required. Every `/api` endpoint returns `{ success, data }` or
`{ success, error }`. `GET /health` is the exception: it answers with a plain
object so an uptime probe does not have to know the envelope.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/scan` | Scan one URL. Body: `{ "url": "example.com", "noCache": false }` |
| `POST /api/scan/batch` | Scan up to 10 URLs. Body: `{ "urls": [...] }` |
| `GET /api/checks` | The catalog of every check, with weights and fixes |
| `GET /health` | `{ status, version, uptimeSeconds, timestamp }` |

```bash
curl -X POST http://localhost:3001/api/scan -H "Content-Type: application/json" -d '{"url":"example.com"}'
```

A batch always returns 200 once the request itself is valid. Each entry carries
its own `ok` flag and error text, so one unreachable URL does not fail the other
nine.

Status codes say whose problem a failure is:

| Code | Meaning |
| --- | --- |
| 400 | The URL or the request body was rejected. A redirect hop that lands on a private address is also a 400, so a 400 does not always mean nothing left the process. |
| 413 | Request body over 16 KB. |
| 429 | Rate limit. Read `Retry-After`. |
| 502 | The target site failed: an error status, a non-HTML response, a page over 2 MB, or a connection that did not complete. |
| 504 | A timeout: either a single hop past 15 seconds or the whole scan past 30. |
| 404 | No such route, as JSON rather than HTML. |

## Testing

```bash
npm test
```

401 tests on Node's built-in runner. [TEST_RESULTS.md](TEST_RESULTS.md) lists
what each suite covers and the manual passes that go with it.

## Deployment

Deploys as a single Node web service.

**Render:** push to GitHub, then choose New → Blueprint and select the repo.
[render.yaml](render.yaml) configures the build, start command, health check,
and environment. Its `buildCommand` is `npm ci --include=dev && npm run build`,
because `NODE_ENV=production` applies to the build too and would otherwise skip
the devDependencies that hold `tsc` and `vite`.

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
sees. It analyses one page per scan rather than crawling a whole site, and it
only reaches public hosts on port 80 or 443, so a staging site behind a VPN or
on port 8080 cannot be scanned.

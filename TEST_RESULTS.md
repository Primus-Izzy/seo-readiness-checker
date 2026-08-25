# Verification

Last run 2026-08-25 against v2.0.0, the version `/health` reports.

## Automated tests

```bash
npm test
```

That runs `node --import tsx --test "src/**/*.test.ts"` in the backend
workspace: Node's built-in runner, no framework. Result: 401 tests in 75 suites,
401 passing, 0 failing, about 42 seconds on a laptop.

| Suite | Tests |
| --- | --- |
| `checks/technical.test.ts` | 46 |
| `checks/analyze.test.ts` | 45 |
| `checks/geo.test.ts` | 37 |
| `checks/content.test.ts` | 35 |
| `checks/performance.test.ts` | 35 |
| `checks/robotsParser.test.ts` | 31 |
| `checks/accessibility.test.ts` | 29 |
| `checks/context.test.ts` | 25 |
| `checks/meta.test.ts` | 25 |
| `checks/crawl.test.ts` | 22 |
| `server.test.ts` | 21 |
| `checks/social.test.ts` | 16 |
| `services/scoring.test.ts` | 15 |
| `services/urlGuard.test.ts` | 13 |
| `services/cache.test.ts` | 6 |

### What each suite covers

**`checks/analyze.test.ts`** runs the whole report pipeline against fixed HTML.
It pins the structural invariants first: every emitted check id exists in the
catalog, no id is emitted twice, the summary buckets are counted independently
and compared, and a well built page has to score highly rather than merely
above a loose floor. Then per-check behaviour across every category, including
a robots.txt that is genuinely absent versus one that could not be read, an
llms.txt that could not be read, named AI crawler blocking, schema type
extraction from `@graph`, and the GEO checks for answer opening, question
headings, attribution, freshness, and landmarks.

**`checks/meta.test.ts`** covers robots meta directives, canonical target
comparison, and case-insensitive attribute matching. `content.test.ts` covers H1
text rather than the bare element, markup inside `template` not counting as
content, word count at and around zero, text ratio, and anchor quality.
`context.test.ts` covers word counting in scripts without spaces, what counts as
a real dimension declaration, attribute matching, and internal host matching.

**`checks/crawl.test.ts`** covers the robots.txt verdict for the scanned URL and
the `X-Robots-Tag` header. `technical.test.ts` covers header lookups, HSTS,
compression, mixed content, favicon, redirect chains, structured data, and value
discipline: the schema type list is capped and one absurdly long `@type` cannot
stretch a check value. `social.test.ts` covers the `twitter:card` and `og:type`
vocabularies and keeps the two image verdicts agreeing with each other.
`performance.test.ts` covers each threshold in response time, HTML size, render
blocking resources, DOM size, and image dimensions. `accessibility.test.ts`
covers alt text, heading order, form labels, table headers, and iframe titles.

**`checks/geo.test.ts`** covers the AI search checks on their own: site file
probes reporting unknown as unknown, the direct answer opening respecting
document order, author attribution scoped to the content region, dates parsed
and reported at their real granularity, question headings needing a question,
landmarks matched by ARIA role as well as by tag, and extractable blocks and
citations scoped to the content rather than counting nav and footer links.

**`checks/robotsParser.test.ts`** covers RFC 9309 behaviour: path matching with
wildcards and end anchors, site-wide forms such as `Disallow: /*`, group merging
when one agent appears twice, exact agent groups beating the wildcard, `Allow`
reopening a blocked group, and named AI crawler detection.

**`services/scoring.test.ts`** covers catalog integrity (every check has a
sensible weight and usable remediation text, and no fix text uses an em dash,
per the brand voice rules), weighted scoring, half credit for warnings,
exclusion of informational checks, the score bands, per category scores, and
recommendation ordering by recoverable points.

**`services/urlGuard.test.ts`** covers normalization and the SSRF guard:
loopback, private ranges, the cloud metadata endpoint, IPv4-mapped IPv6,
embedded credentials, non-HTTP schemes, non-standard ports, and malformed input,
plus `assertPublicHost` accepting public IP literals.

**`services/cache.test.ts`** covers TTL expiry, least-recently-used eviction,
`clear`, and that the concurrency limiter never exceeds its limit and releases
its slot when a task throws.

**`server.test.ts`** mounts the app through `createApp()` on an ephemeral port
and covers the routes: `/health`, `/api/checks` against the catalog size, the
404 JSON shape, every rejection branch on both scan routes, malformed JSON as
400 and an oversized body as 413, a forged `X-Forwarded-For` failing to reset
the rate limit bucket unless `TRUST_PROXY` is set, cross-origin requests getting
no allow-origin header unless `CORS_ORIGIN` names them, and the SPA fallback
never shadowing `/api`, never turning a missing asset into `index.html`, and
setting the right cache headers.

### Known gaps

The base `backend/tsconfig.json` excludes `**/*.test.ts`, and the runner
executes them through `tsx`, so no command in the repo type-checks the test
files themselves.

DNS pinning has no test. The guard resolves once and pins the socket to the
vetted address, but nothing asserts that a resolver answering public first and
private second is refused on the second answer. The same goes for the cache byte
budget and the DNS lookup deadline: both are implemented, neither is covered.

## Manual verification

Run before a release. The commands below were run for this entry and are
reported with their result.

```bash
npx tsc --noEmit -p backend/tsconfig.json    # clean
npx tsc --noEmit -p frontend/tsconfig.json   # clean
npm run build                                # backend tsc and vite build both succeed
```

**Generated site files.** `npm run build` must produce `frontend/dist/robots.txt`
and `frontend/dist/sitemap.xml` carrying the configured origin and no other.
Proof for this entry:

```bash
VITE_SITE_URL=https://audit.example npm run build --workspace=frontend
grep -i sitemap frontend/dist/robots.txt   # Sitemap: https://audit.example/sitemap.xml
grep loc frontend/dist/sitemap.xml         # <loc>https://audit.example/</loc>
```

Then rebuild with the real value so `dist` matches `frontend/.env`.

**Browser pass.** Start the production server with `NODE_ENV=production` and
walk through: a single scan, a re-scan of the same URL (the report must change
when the site did, which means `noCache` reached the API), a batch of several
URLs including one that fails, switching to another tab mid-batch and back, the
fix guide, the API docs, the report filters, dark mode, CSV and JSON export, and
print preview in both themes.

**Keyboard and screen reader pass.** Tab from the URL field into the report
without going back through the header, confirm the score is announced when the
report lands, and confirm the empty state reads correctly under each of the
three filters.

**Self-audit.** Scan the deployed site with itself. This is the check that
catches drift between what the tool asks of other sites and what it does on its
own: `robots.txt` and `sitemap.xml` must carry the deployed origin rather than
the template one, `llms.txt` must be reachable, and the AI crawler check must
report every crawler allowed. A cross-domain sitemap is the exact failure this
tool exists to report, so it should never be the one shipping it.

**SSRF rejections.** Confirm against the running endpoint, not only in unit
tests, that `localhost`, `http://127.0.0.1/`, `http://169.254.169.254/`,
`file:///etc/passwd`, and `http://example.com:9200/` are each refused with the
message that names the real reason.

Two bugs were originally found by the browser pass rather than by reading code,
which is why it stays on the list: subdomain links were being classified as
external, and a bot-specific `Disallow: /` was being read as a site-wide block.

# Verification

Last run 2026-08-25 against v2.0.0.

## Automated tests

```bash
npm test
```

Node's built-in test runner, no framework. Five suites:

**`checks/analyze.test.ts`** exercises the whole report pipeline against fixed
HTML. It asserts structural invariants that would otherwise fail silently: every
check id the scanner emits has a catalog definition, no id is emitted twice, and
the summary counts add up to the check list length. Then per-check behaviour:
canonical read from `href` and compared to the page URL, duplicate canonical and
title detection, `noindex` in both the meta tag and the `X-Robots-Tag` header,
zoom-blocking viewports, legacy `http-equiv` charset, mixed content, redirect
chains, JSON-LD validity and `@graph` type extraction, word count with scripts
excluded, subdomain-aware link classification, generic anchor text, image alt
counting, skipped heading levels, form labels, and the full GEO and AEO set
including named AI crawler blocking.

**`checks/robotsParser.test.ts`** covers robots.txt grouping rules: consecutive
`User-agent` lines share a rule block, an exact agent group wins over the
wildcard, `Allow: /` reopens a blocked group, and a bot-specific `Disallow: /`
does not mean the site blocks everyone.

**`services/scoring.test.ts`** covers catalog integrity (every check has a valid
weight and usable remediation text, and no fix text uses an em dash, per the
brand voice rules), weighted scoring, half credit for warnings, exclusion of
informational checks, the brand score bands at each boundary, per category
scores, and recommendation ordering.

**`services/cache.test.ts`** covers TTL expiry, least-recently-used eviction, and
that the concurrency limiter never exceeds its limit and releases its slot when a
task throws.

**`services/urlGuard.test.ts`** covers the SSRF guard: loopback, private ranges,
the cloud metadata endpoint, IPv4-mapped IPv6, embedded credentials, non-HTTP
schemes, and malformed input, plus URL normalization.

## Manual verification

Both typecheck passes run clean (`tsc --noEmit` for backend and frontend), lint
passes, and the production build succeeds.

The production server was run locally and driven through the browser: single
scans, batch scans, the fix guide, API docs, filters, dark mode, and export
controls. SSRF rejections were confirmed against the live endpoint rather than
only in unit tests.

Two bugs were found this way rather than by reading code, which is why the
manual pass matters: subdomain links were being classified as external, and a
bot-specific `Disallow: /` was being read as a site-wide block.

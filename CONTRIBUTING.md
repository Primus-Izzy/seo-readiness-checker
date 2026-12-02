# Contributing

Thanks for helping. Bug reports, wrong verdicts with the URL or HTML that
produced them, and pull requests are all welcome. Security problems go through
[SECURITY.md](SECURITY.md) instead of a public issue.

## Setup

You need Node.js 20 or newer (CI runs 20 and 22) and npm 9 or newer.

```bash
git clone https://github.com/Primus-Izzy/seo-readiness-checker.git
cd seo-readiness-checker
npm ci
npm run dev
```

`npm run dev` starts the API on http://localhost:3001 and the Vite dev server on
http://localhost:3000, which proxies `/api` to the API. The repository is an npm
workspace: `backend/` is Express, Cheerio and undici, `frontend/` is React 18,
Vite and Tailwind.

## Checks to run before a pull request

```bash
npm run lint          # ESLint, zero warnings allowed
npm test              # type-checks, then runs both test suites
npm run build         # TypeScript build and the production bundle
npm run format:check  # Prettier
```

CI runs the same commands on Node 20 and 22, plus the end-to-end suite.

`npm test` type-checks the test files as well as the source, then runs the
backend and frontend suites on Node's built-in test runner. There is no watch
mode; run one file with `npx tsx --test backend/src/checks/meta.test.ts`.

### End-to-end scans

```bash
npm run test:e2e
```

This scans a fixture web of realistic pages (`backend/e2e/fixtures.ts`)
through the real HTTP API, SSRF guard, sockets and TLS. The guard refuses
loopback addresses on purpose, so the runner (`backend/e2e/run.sh`) serves the
fixtures from `203.0.113.10` inside a private Linux network namespace and
points the fixture hostnames there through the test resolver. It needs Linux
with `unshare`, `ip` and `openssl`, run as root or as a user allowed to create
user namespaces. On Ubuntu 24.04 run it through sudo:

```bash
sudo env "PATH=$PATH" npm run test:e2e
```

Run anywhere else, the suite skips itself.

## Style

- Formatting is Prettier, configured in `backend/.prettierrc` and
  `frontend/.prettierrc`. `npm run format` rewrites, `npm run format:check`
  verifies.
- TypeScript is strict in both packages. Avoid `any`; ESLint warns on it and
  warnings fail the build.
- Text a user reads (check messages, fix text, UI copy) is plain and specific:
  say what was found and what to do. Fix text in the catalog avoids em dashes,
  and a test enforces that.
- Keep pull requests small and put the test next to the fix. A wrong verdict
  should come with a test that fails without the fix.

## How a scan works

1. `backend/src/services/urlGuard.ts` normalises the URL, resolves the host
   once, refuses private and reserved addresses and every port except 80 and
   443, and pins the connection to the address it checked. Every redirect hop
   goes through the same steps.
2. `backend/src/services/seoScanner.ts` fetches the page, then probes
   robots.txt, llms.txt, favicon.ico and the sitemap. Each probe ends as
   `found`, `absent` (a real 404 or 410) or `unavailable` (timeout, 429, 5xx).
3. `backend/src/checks/context.ts` parses the HTML once and derives what the
   checks share: text, headings, links, images and schema.
4. One module per category in `backend/src/checks/` returns results, and
   `backend/src/services/scoring.ts` merges them with the catalog, scores them
   and orders the fixes.

## Adding a check

`backend/src/checks/catalog.ts` is the single source of truth. A check that is
not in the catalog does not exist, and every check in the catalog must be
emitted on every scan.

1. **Define it in the catalog.** Add an entry to `CHECK_DEFS` with a short id,
   a `label`, a `category`, a `weight` from 1 (minor) to 5 (critical), and a
   `fix` that tells the reader what to do. `GET /api/checks` and the Fix Guide
   pick it up from there.

   ```ts
   'meta-refresh': {
     label: 'Meta Refresh',
     category: 'meta',
     weight: 2,
     fix: 'Replace the meta refresh with a server side 301 redirect.',
   },
   ```

2. **Emit exactly one result.** In the module for that category (for example
   `backend/src/checks/meta.ts`) push one `{ id, status, message, value? }`
   per scan, whatever the page looks like.

   - `pass`, `warning` and `fail` count toward the score (1, 0.5 and 0 times
     the weight).
   - `info` means the check does not apply or could not be measured. It is
     left out of the score. A file that could not be read is `info`, never a
     missing file.
   - Read page content through `ctx.$text` when it should be what renders
     (it has script, style, template and svg removed) and `ctx.$` when you
     need raw markup. Match attribute values case-insensitively with the
     helpers in `context.ts`, and select from the document root: cheerio's
     `.find()` on an element with many children is quadratic.
   - Messages and values that quote the page are capped at 500 characters for
     you, but keep them short.

3. **Test it.** Add cases to the module's test file, covering each status the
   check can return. Then add the new id to each expectation table in
   `backend/e2e/scan.e2e.test.ts`: those tables list a verdict for every check
   on six realistic pages, so the suite fails until the new check has one.

4. **Update the counts people see.** The number of checks appears in UI copy
   and docs. `git grep -n "59"` finds them.

5. **Optional: a copy-paste fix.** `frontend/src/lib/snippets.ts` builds the
   markup shown under a failing check. Add a builder there if the fix is a
   snippet of HTML or a line of robots.txt.

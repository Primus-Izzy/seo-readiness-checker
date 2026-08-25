# Quick Start

Requires Node.js 20 or newer.

## 1. Install

```bash
npm install
```

## 2. Run in development

```bash
npm run dev
```

Open http://localhost:3000. The Vite dev server proxies `/api` to the backend on
port 3001.

## 3. Try a scan

Enter any public URL, or call the API directly:

```bash
curl -X POST http://localhost:3001/api/scan -H "Content-Type: application/json" -d '{"url":"example.com"}'
```

## 4. Run the tests

```bash
npm test
```

401 tests on Node's built-in runner. No framework, no watch mode.

## 5. Build and run production

Set your own domain in [frontend/.env](frontend/.env) first. `VITE_SITE_URL`
fills the canonical, Open Graph, `robots.txt`, and `sitemap.xml` URLs, and the
build stops if it is empty.

```bash
npm run build
```

Then start it with `NODE_ENV=production`, which makes the backend serve the built
frontend on a single port:

```bash
npm start
```

On Windows PowerShell, set the variable first:

```bash
$env:NODE_ENV='production'; npm start
```

Open http://localhost:3001.

## Troubleshooting

**"Hostname is not a public domain"** is the SSRF guard doing its job. The
scanner only accepts public hostnames, so `localhost`, anything ending in
`.local`, and any bare name without a dot are refused. The neighbouring messages
come from the same guard: "Scanning private or reserved IP addresses is not
allowed" for an address you typed, and "Hostname resolves to a private or
reserved address" for one that DNS returned.

**"Only ports 80 and 443 can be scanned"** is also by design. The endpoint is
public and unauthenticated, so it does not fetch arbitrary host and port pairs
and report how they answered.

**"robots.txt could not be read, so crawl rules were not evaluated"** means the
probe timed out or the server answered 429 or 5xx. The scanner says it does not
know rather than guessing that the file is missing, so that check and the AI
crawler check turn informational and drop out of the score.

**A low word count on a site you know has content** usually means the page
renders its text with JavaScript. The scanner reads server-rendered HTML, which
is what a crawler sees.

**Port 3001 already in use:** set `PORT` to something else before starting.
Nothing loads a `.env` file for the backend, so set it in your shell or on the
platform: `PORT=4000 npm start`, or `$env:PORT='4000'; npm start` on PowerShell.

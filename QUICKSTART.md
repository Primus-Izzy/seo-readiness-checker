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

## 5. Build and run production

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
scanner only accepts public domains, so `localhost` and private IP addresses are
refused by design.

**A low word count on a site you know has content** usually means the page
renders its text with JavaScript. The scanner reads server-rendered HTML, which
is what a crawler sees.

**Port 3001 already in use:** set `PORT` to something else before starting.

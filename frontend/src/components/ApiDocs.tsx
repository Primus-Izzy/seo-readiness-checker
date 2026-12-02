interface StatusCode {
  code: string;
  meaning: string;
}

interface EndpointProps {
  id: string;
  method: string;
  path: string;
  description: string;
  request?: string;
  response: string;
  codes: StatusCode[];
}

/** Every anchor in the page, in page order, so the contents cannot drift. */
const SECTIONS = [
  { id: 'scan', label: 'POST /api/scan' },
  { id: 'analyze', label: 'POST /api/analyze' },
  { id: 'batch', label: 'POST /api/scan/batch' },
  { id: 'checks', label: 'GET /api/checks' },
  { id: 'health', label: 'GET /health' },
  { id: 'errors', label: 'Errors' },
  { id: 'safety', label: 'Safety' },
];

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="code-block mt-2">
      <code>{children}</code>
    </pre>
  );
}

function StatusCodes({ codes }: { codes: StatusCode[] }) {
  return (
    <>
      <h3 className="eyebrow mt-6">Status codes</h3>
      <dl className="mt-2 space-y-2">
        {codes.map((entry) => (
          <div key={entry.code} className="flex gap-4 text-sm">
            <dt className="w-12 shrink-0 font-mono font-semibold text-ink">{entry.code}</dt>
            <dd className="max-w-prose text-ink2">{entry.meaning}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Endpoint({ id, method, path, description, request, response, codes }: EndpointProps) {
  return (
    <section id={id} className="card-raised scroll-mt-16 p-6" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="flex flex-wrap items-center gap-3">
        {/* The method chip stays neutral: the accent is spent on actions and
            pass states, and a green POST is neither. */}
        <span className="rounded-lg border border-line bg-sunken px-2 py-1 font-mono text-label text-ink2">
          {method}
        </span>
        <code className="font-mono text-base font-semibold text-ink">{path}</code>
      </h2>
      <p className="mt-3 max-w-prose text-sm text-ink2">{description}</p>
      {request && (
        <>
          <h3 className="eyebrow mt-6">Request</h3>
          <CodeBlock>{request}</CodeBlock>
        </>
      )}
      <h3 className="eyebrow mt-6">Response</h3>
      <CodeBlock>{response}</CodeBlock>
      <StatusCodes codes={codes} />
    </section>
  );
}

export default function ApiDocs() {
  return (
    <div className="py-12">
      <header className="mb-12">
        <p className="eyebrow">Reference</p>
        <h1 className="mt-2 text-title font-bold text-ink">API</h1>
        <p className="mt-3 max-w-prose text-base text-ink2">
          The scanner is a JSON API. No key is needed. Requests are rate limited per IP, every 15
          minutes: 200 requests across all of <code className="font-mono text-sm">/api</code>, 60
          calls to <code className="font-mono text-sm">/api/scan</code> and{' '}
          <code className="font-mono text-sm">/api/analyze</code> combined, and 10 batch scans. Scan
          results are cached in memory for five minutes per URL.
        </p>
      </header>

      <div className="lg:grid lg:grid-cols-[180px_minmax(0,1fr)] lg:items-start lg:gap-12">
        {/* A reference page is read by jumping, not scrolling, so on a wide
            screen the contents stay in view. */}
        <nav
          aria-label="On this page"
          className="no-print mb-8 hidden lg:sticky lg:top-16 lg:mb-0 lg:block"
        >
          <p className="eyebrow">On this page</p>
          <ul className="mt-2 space-y-1">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="tap flex items-center rounded-lg px-3 py-2 font-mono text-caption text-ink2 hover:bg-sunken hover:text-ink"
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="space-y-8">
          <Endpoint
            id="scan"
            method="POST"
            path="/api/scan"
            description="Scan one URL and return the full report, including every check, category scores, and prioritised fixes."
            request={`curl -X POST https://your-host/api/scan \\
  -H "Content-Type: application/json" \\
  -d '{"url": "example.com", "noCache": false}'`}
            response={`{
  "success": true,
  "data": {
    "url": "example.com",
    "finalUrl": "https://example.com/",
    "score": 74,
    "rating": { "band": "fair", "label": "Fair", "summary": "..." },
    "summary": { "passed": 39, "warnings": 9, "failed": 6, "info": 5, "total": 59 },
    "categories": [ { "id": "meta", "label": "Meta & Indexing", "score": 88, ... } ],
    // A category whose checks all came back "info" has "score": null.
    "checks": [ { "id": "title", "status": "pass", "message": "...", "fix": "..." } ],
    "recommendations": [ { "id": "h1", "impact": "high", "fix": "..." } ],
    "details": { "statusCode": 200, "loadTimeMs": 412, ... }
  }
}`}
            codes={[
              {
                code: '200',
                meaning:
                  'The report was built. The scanned page may itself have returned anything.',
              },
              {
                code: '400',
                meaning:
                  'No url in the body, or the URL was refused: a private address, a port other than 80 or 443, or an unsupported scheme. A redirect to a private address is refused the same way, after the first request.',
              },
              {
                code: '429',
                meaning:
                  'The 60 scans per 15 minutes were used up. Retry-After says how long to wait.',
              },
              {
                code: '502',
                meaning:
                  'The target site failed: an error status, a non-HTML response, a page over 2 MB, or no connection.',
              },
              {
                code: '503',
                meaning: 'Every scan slot is busy. Retry-After says when to try again.',
              },
              { code: '504', meaning: 'The target site took too long to respond.' },
            ]}
          />

          <Endpoint
            id="analyze"
            method="POST"
            path="/api/analyze"
            description="Run the same checks against HTML you already have, with no network request. Reaches localhost, staging behind a VPN, pages that need a login, and sites that turn scanners away. The URL is only used for the canonical, link, and HTTPS checks, so private hosts and non-standard ports are accepted here. HTML is capped at 2 MB, and a larger document returns 413."
            request={`curl -X POST https://your-host/api/analyze \\
  -H "Content-Type: application/json" \\
  -d "{\\"url\\": \\"http://localhost:3000/pricing\\", \\"html\\": \\"<!doctype html>...\\"}"`}
            response={`{
  "success": true,
  "data": {
    "url": "http://localhost:3000/pricing",
    "finalUrl": "http://localhost:3000/pricing",
    "score": 71,
    "checks": [ { "id": "robots-txt", "status": "info",
                  "message": "robots.txt could not be read, so crawl rules were not evaluated" } ],
    "details": { "loadTimeMs": 0, "htmlBytes": 24680, ... }
  }
}

Same report shape as /api/scan. Because nothing is fetched, robots.txt, the
sitemap, llms.txt, AI crawler access, response time, the /favicon.ico fallback,
and every check that reads
a response header (compression, HSTS, X-Content-Type-Options, X-Robots-Tag)
report as "info": not evaluated, rather than absent.`}
            codes={[
              { code: '200', meaning: 'The report was built from the HTML you sent.' },
              {
                code: '400',
                meaning: 'No url, no html, or a URL that is not a usable http or https address.',
              },
              { code: '413', meaning: 'The HTML was over 2 MB. The error names the limit.' },
              {
                code: '429',
                meaning:
                  'This shares the 60 per 15 minutes with /api/scan. Retry-After says how long to wait.',
              },
              { code: '500', meaning: 'The HTML could not be analysed at all.' },
            ]}
          />

          <Endpoint
            id="batch"
            method="POST"
            path="/api/scan/batch"
            description="Scan up to 10 URLs in one request. Each entry succeeds or fails independently, so one bad URL does not sink the batch."
            request={`curl -X POST https://your-host/api/scan/batch \\
  -H "Content-Type: application/json" \\
  -d '{"urls": ["example.com", "example.com/pricing"]}'`}
            response={`{
  "success": true,
  "data": {
    "results": [
      { "url": "example.com", "ok": true, "report": { ... } },
      { "url": "bad.invalid", "ok": false, "error": "Could not resolve hostname" }
    ],
    "scanned": 1,
    "failed": 1
  }
}`}
            codes={[
              {
                code: '200',
                meaning:
                  'The batch ran, two pages at a time. A URL that failed is reported inside results with ok false, not as an HTTP error.',
              },
              {
                code: '400',
                meaning:
                  'No urls array, an empty one, more than 10 entries, or nothing usable in it.',
              },
              {
                code: '429',
                meaning:
                  'The 10 batches per 15 minutes were used up. Retry-After says how long to wait.',
              },
            ]}
          />

          <Endpoint
            id="checks"
            method="GET"
            path="/api/checks"
            description="The catalog of every check, with its category, weight, and remediation text. Useful for building your own reporting on top of the scanner."
            response={`{
  "success": true,
  "data": {
    "categories": { "meta": "Meta & Indexing", "geo": "AI Search (GEO/AEO)", ... },
    "checks": [ { "id": "title", "label": "Page Title", "category": "meta", "weight": 5, "fix": "..." } ],
    "total": 59
  }
}`}
            codes={[
              {
                code: '200',
                meaning: 'The catalog. It changes only when the scanner ships new checks.',
              },
              {
                code: '429',
                meaning:
                  'The shared limit on /api/ was reached. Retry-After says how long to wait.',
              },
            ]}
          />

          <Endpoint
            id="health"
            method="GET"
            path="/health"
            description="Liveness probe with the running version and uptime."
            response={`{ "status": "healthy", "version": "2.0.0", "uptimeSeconds": 1284, "timestamp": "..." }`}
            codes={[
              {
                code: '200',
                meaning:
                  'The process is up. This route sits outside /api/, so the API rate limits do not apply to it.',
              },
            ]}
          />

          <section id="errors" className="card-raised scroll-mt-16 p-6">
            <h2 className="text-section font-semibold text-ink">Errors</h2>
            <p className="mt-2 max-w-prose text-sm text-ink2">
              Failures return{' '}
              <code className="font-mono text-sm">{'{ "success": false, "error": "..." }'}</code>{' '}
              with a status that says whose problem it is. 400 means the request or the URL was
              refused, for example a private address, a non-standard port or an unsupported scheme,
              including a redirect that leads to one. 413 means the request body was too large,
              which for <code className="font-mono text-sm">/api/analyze</code> means HTML over 2
              MB. 429 means you hit a rate limit and 503 that every scan slot is busy; both carry
              Retry-After. 502 means the target site failed to respond properly and 504 that it
              timed out. 500 is a fault in the scanner itself.
            </p>
          </section>

          <section id="safety" className="card-raised scroll-mt-16 p-6">
            <h2 className="text-section font-semibold text-ink">Safety</h2>
            <p className="mt-2 max-w-prose text-sm text-ink2">
              Every hostname is resolved before a request is made, and private, loopback,
              link-local, and cloud metadata addresses are refused, on the original URL and on every
              redirect hop. Each fetch times out after 15 seconds, a whole scan after 30, and a page
              over 2 MB is rejected rather than truncated.{' '}
              <code className="font-mono text-sm">/api/analyze</code> makes no outbound request at
              all, which is why it accepts addresses the scanner refuses.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

interface EndpointProps {
  method: string;
  path: string;
  description: string;
  request?: string;
  response: string;
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="mt-2 overflow-x-auto rounded-brand border border-line bg-bg p-4 font-mono text-xs leading-relaxed text-ink2">
      <code>{children}</code>
    </pre>
  );
}

function Endpoint({ method, path, description, request, response }: EndpointProps) {
  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-md border border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] px-2.5 py-1 font-mono text-xs font-bold text-primary-dark">
          {method}
        </span>
        <code className="font-mono text-sm font-semibold text-ink">{path}</code>
      </div>
      <p className="mt-3 text-sm text-ink2">{description}</p>
      {request && (
        <>
          <h3 className="mt-4 text-xs font-bold uppercase tracking-wide text-ink3">Request</h3>
          <CodeBlock>{request}</CodeBlock>
        </>
      )}
      <h3 className="mt-4 text-xs font-bold uppercase tracking-wide text-ink3">Response</h3>
      <CodeBlock>{response}</CodeBlock>
    </section>
  );
}

export default function ApiDocs() {
  return (
    <div className="space-y-6 py-8">
      <section>
        <h1 className="text-2xl font-bold text-ink">API</h1>
        <p className="mt-1 max-w-2xl text-ink2">
          The scanner is a JSON API. No key is needed. Requests are rate limited per IP: 60 calls to{' '}
          <code className="font-mono text-xs">/api/scan</code> and{' '}
          <code className="font-mono text-xs">/api/analyze</code> combined, and 10 batch scans, every 15 minutes.
          Scan results are cached for five minutes per URL.
        </p>
      </section>

      <Endpoint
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
    "summary": { "passed": 38, "warnings": 9, "failed": 6, "info": 5, "total": 59 },
    "categories": [ { "id": "meta", "label": "Meta & Indexing", "score": 88, ... } ],
    "checks": [ { "id": "title", "status": "pass", "message": "...", "fix": "..." } ],
    "recommendations": [ { "id": "h1", "impact": "high", "fix": "..." } ],
    "details": { "statusCode": 200, "loadTimeMs": 412, ... }
  }
}`}
      />

      <Endpoint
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
sitemap, llms.txt, AI crawler access, response time and compression report as
"info" rather than as absent, and header checks such as HSTS see no headers.`}
      />

      <Endpoint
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
      />

      <Endpoint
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
      />

      <Endpoint
        method="GET"
        path="/health"
        description="Liveness probe with the running version and uptime."
        response={`{ "status": "healthy", "version": "2.0.0", "uptimeSeconds": 1284, "timestamp": "..." }`}
      />

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-ink">Errors</h2>
        <p className="mt-2 text-sm text-ink2">
          Failures return <code className="font-mono text-xs">{'{ "success": false, "error": "..." }'}</code> with a
          status that says whose problem it is. 400 means the URL was rejected before any request went out, for
          example a private address or an unsupported scheme. 413 means the request body was too large, which for{' '}
          <code className="font-mono text-xs">/api/analyze</code> means HTML over 2 MB. 502 means the target site
          failed to respond properly, 504 means it timed out, and 429 means you hit the rate limit.
        </p>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-ink">Safety</h2>
        <p className="mt-2 text-sm text-ink2">
          Every hostname is resolved before a request is made, and private, loopback, link-local, and cloud
          metadata addresses are refused, on the original URL and on every redirect hop. Each fetch times out after
          15 seconds, a whole scan after 30, and a page over 2 MB is rejected rather than truncated.{' '}
          <code className="font-mono text-xs">/api/analyze</code> makes no outbound request at all, which is why it
          accepts addresses the scanner refuses.
        </p>
      </section>
    </div>
  );
}

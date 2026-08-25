import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB
const PROBE_TIMEOUT_MS = 6_000;
const PROBE_MAX_BYTES = 200 * 1024;

const USER_AGENT =
  'Mozilla/5.0 (compatible; SEOReadinessChecker/2.0; +https://github.com/Primus-Izzy/seo-readiness-checker)';

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

/**
 * Normalize user input into an absolute http(s) URL.
 * Throws UnsafeUrlError for anything that cannot be scanned.
 */
export function normalizeUrl(input: string): URL {
  const trimmed = input.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    throw new UnsafeUrlError('Invalid URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError('Only http and https URLs are supported');
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError('URLs with embedded credentials are not allowed');
  }
  if (!url.hostname || !url.hostname.includes('.') || url.hostname.endsWith('.local')) {
    throw new UnsafeUrlError('Hostname is not a public domain');
  }
  return url;
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local and cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast, reserved, broadcast
  );
}

function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) {
    const lower = ip.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIPv4(mapped[1]);
    if (lower === '::' || lower === '::1') return true;
    return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return true; // not an IP at all, treat as unsafe
}

/**
 * Resolve the hostname and reject if any resolved address is private or reserved.
 * Prevents requests against localhost, internal networks, and cloud metadata.
 */
export async function assertPublicHost(url: URL): Promise<void> {
  const host = url.hostname;

  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new UnsafeUrlError('Scanning private or reserved IP addresses is not allowed');
    }
    return;
  }

  let addresses;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeUrlError(`Could not resolve hostname: ${host}`);
  }

  if (addresses.length === 0 || addresses.some((addr) => isPrivateIp(addr.address))) {
    throw new UnsafeUrlError('Hostname resolves to a private or reserved address');
  }
}

/** Decode a response body using the charset from its Content-Type, falling back to UTF-8. */
function decodeBody(buffer: Buffer, contentType: string): string {
  const match = contentType.match(/charset=["']?([\w-]+)/i);
  if (match) {
    try {
      return new TextDecoder(match[1].toLowerCase()).decode(buffer);
    } catch {
      // unknown label, fall through to UTF-8
    }
  }
  return buffer.toString('utf8');
}

async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  onOverflow: 'throw' | 'truncate'
): Promise<{ buffer: Buffer; size: number }> {
  const reader = body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        if (onOverflow === 'throw') {
          throw new Error('Page is too large to scan (over 5 MB of HTML)');
        }
        break;
      }
      chunks.push(value);
    }
  }
  return { buffer: Buffer.concat(chunks), size };
}

export interface FetchResult {
  html: string;
  finalUrl: string;
  loadTime: number;
  size: number;
  statusCode: number;
  headers: Record<string, string>;
  /** Every URL visited, starting with the requested one and ending at the final page. */
  redirectChain: string[];
}

/**
 * Fetch a page with SSRF-safe redirect handling, a timeout, and a size cap.
 * Every redirect hop is re-validated against private address ranges.
 */
export async function safeFetchPage(input: string): Promise<FetchResult> {
  let url = normalizeUrl(input);
  const redirectChain: string[] = [url.href];
  const startTime = Date.now();

  for (let redirects = 0; ; redirects++) {
    await assertPublicHost(url);

    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'gzip, deflate, br',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('Redirect response missing Location header');
      if (redirects >= MAX_REDIRECTS) throw new Error('Too many redirects');
      url = normalizeUrl(new URL(location, url).href);
      redirectChain.push(url.href);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Failed to fetch page: HTTP ${response.status} ${response.statusText}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) {
      await response.body?.cancel();
      throw new Error(`URL did not return an HTML page (content-type: ${contentType})`);
    }

    const { buffer, size } = await readCapped(response.body, MAX_RESPONSE_BYTES, 'throw');

    return {
      html: decodeBody(buffer, contentType),
      finalUrl: url.href,
      loadTime: Date.now() - startTime,
      size,
      statusCode: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      redirectChain,
    };
  }
}

export interface ProbeResult {
  ok: boolean;
  status?: number;
  contentType?: string;
  text?: string;
}

/**
 * SSRF-safe lightweight GET for auxiliary resources such as robots.txt,
 * sitemap.xml, llms.txt, and favicon.ico. Never throws: network errors are
 * reported as { ok: false }.
 */
export async function safeProbe(target: string): Promise<ProbeResult> {
  try {
    let url = normalizeUrl(target);

    for (let redirects = 0; redirects <= 3; redirects++) {
      await assertPublicHost(url);

      const response = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        headers: { 'User-Agent': USER_AGENT },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) return { ok: false, status: response.status };
        url = normalizeUrl(new URL(location, url).href);
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel();
        return { ok: false, status: response.status };
      }

      const { buffer } = await readCapped(response.body, PROBE_MAX_BYTES, 'truncate');
      return {
        ok: true,
        status: response.status,
        contentType: response.headers.get('content-type') || '',
        text: buffer.toString('utf8'),
      };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

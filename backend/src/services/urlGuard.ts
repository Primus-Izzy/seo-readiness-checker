import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import type { ProbeOutcome } from '../checks/context.js';
import { APP_VERSION } from '../version.js';

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const PROBE_TIMEOUT_MS = 6_000;
const PROBE_MAX_BYTES = 200 * 1024;
/** Google reads the first 500 KB of a robots.txt, so we read the same amount. */
export const ROBOTS_MAX_BYTES = 500 * 1024;
const DNS_TIMEOUT_MS = 3_000;

const USER_AGENT = `Mozilla/5.0 (compatible; SEOReadinessChecker/${APP_VERSION}; +https://github.com/Primus-Izzy/seo-readiness-checker)`;

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

/**
 * The target site answered, but not with something that can be scanned: an
 * error status, a non-HTML body, a page over the size cap, or a redirect loop.
 * These messages are written here, so they are safe to show the caller.
 */
export class UpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}

/** An IPv6 literal keeps its brackets in URL.hostname, which isIP does not accept. */
function stripBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

/**
 * Normalize user input into an absolute http(s) URL.
 * Throws UnsafeUrlError for anything that cannot be scanned.
 */
export function normalizeUrl(input: string): URL {
  const trimmed = input.trim();

  // A scheme cannot contain a dot, so "example.com:80/x" is not read as one.
  const scheme = trimmed.match(/^([a-z][a-z0-9+-]*):/i);
  if (scheme && !/^https?$/i.test(scheme[1])) {
    throw new UnsafeUrlError('Only http and https URLs are supported');
  }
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
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new UnsafeUrlError('Only ports 80 and 443 can be scanned');
  }

  const host = stripBrackets(url.hostname);
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new UnsafeUrlError('Scanning private or reserved IP addresses is not allowed');
    }
    return url;
  }
  if (!host || !host.includes('.') || host.endsWith('.local')) {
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

function isPrivateIPv4Bytes(bytes: Uint8Array): boolean {
  return isPrivateIPv4(Array.from(bytes).join('.'));
}

/**
 * Expand an IPv6 literal into its 16 bytes so ranges can be tested numerically.
 * Returns null when the text is not a valid IPv6 address.
 */
export function parseIPv6(literal: string): Uint8Array | null {
  if (isIP(literal) !== 6) return null;
  let text = literal.toLowerCase();

  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);

  // A trailing dotted-quad, as in ::ffff:10.0.0.1, fills the last four bytes.
  let embeddedV4: number[] | null = null;
  if (text.includes('.')) {
    const cut = text.lastIndexOf(':');
    const quad = text.slice(cut + 1);
    if (isIP(quad) !== 4) return null;
    embeddedV4 = quad.split('.').map(Number);
    text = `${text.slice(0, cut + 1)}0:0`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (head.length + tail.length > 8) return null;

  const bytes = new Uint8Array(16);
  head.forEach((group, i) => {
    const value = Number.parseInt(group, 16);
    bytes[i * 2] = value >> 8;
    bytes[i * 2 + 1] = value & 0xff;
  });
  tail.forEach((group, i) => {
    const value = Number.parseInt(group, 16);
    const offset = 16 - (tail.length - i) * 2;
    bytes[offset] = value >> 8;
    bytes[offset + 1] = value & 0xff;
  });
  if (embeddedV4) {
    bytes.set(embeddedV4, 12);
  }
  return bytes;
}

function isZero(bytes: Uint8Array, from: number, to: number): boolean {
  for (let i = from; i < to; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/** Reject every IPv6 range that can reach a private network, the host, or a metadata service. */
function isPrivateIPv6(bytes: Uint8Array): boolean {
  if (isZero(bytes, 0, 16)) return true; // ::/128 unspecified
  if (isZero(bytes, 0, 15) && bytes[15] === 1) return true; // ::1/128 loopback
  if (isZero(bytes, 0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPrivateIPv4Bytes(bytes.subarray(12)); // ::ffff:0:0/96 IPv4-mapped
  }
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
    // 64:ff9b::/96 is NAT64; 64:ff9b:1::/48 is local-use translation, never public.
    if (isZero(bytes, 4, 12)) return isPrivateIPv4Bytes(bytes.subarray(12));
    return true;
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    return isPrivateIPv4Bytes(bytes.subarray(2, 6)); // 2002::/16 6to4 carries an IPv4 address
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) return true; // 2001::/32 Teredo
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true; // 2001:db8::/32 docs
  if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true; // fec0::/10 site-local
  if (bytes[0] === 0xff) return true; // ff00::/8 multicast
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const address = stripBrackets(ip);
  const version = isIP(address);
  if (version === 4) return isPrivateIPv4(address);
  if (version === 6) {
    const bytes = parseIPv6(address);
    return bytes ? isPrivateIPv6(bytes) : true;
  }
  return true; // not an IP at all, treat as unsafe
}

/** The address a connection is allowed to use, and nothing else. */
export interface VettedAddress {
  address: string;
  family: 4 | 6;
}

type HostResolver = (hostname: string) => Promise<LookupAddress[]>;

function systemResolver(hostname: string): Promise<LookupAddress[]> {
  return new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses);
    });
  });
}

let hostResolver: HostResolver = systemResolver;

/** Test seam: swap the DNS resolver. Pass null to restore the system one. */
export function setHostResolverForTests(resolver: HostResolver | null): void {
  hostResolver = resolver ?? systemResolver;
}

/**
 * Resolve a hostname under a deadline. Without one, four hung resolutions pin
 * every libuv worker thread and the whole process stops resolving names.
 */
async function resolveHostname(hostname: string): Promise<LookupAddress[]> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new UnsafeUrlError(`Timed out resolving hostname: ${hostname}`)),
      DNS_TIMEOUT_MS
    );
    timer.unref();
  });

  try {
    return await Promise.race([hostResolver(hostname), deadline]);
  } catch (error) {
    if (error instanceof UnsafeUrlError) throw error;
    throw new UnsafeUrlError(`Could not resolve hostname: ${hostname}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolve the hostname once and return the address the connection must use.
 * Resolving here and letting fetch resolve again would let a rebinding host
 * answer with a public address for the check and a private one for the socket.
 */
export async function assertPublicHost(url: URL): Promise<VettedAddress> {
  const host = stripBrackets(url.hostname);

  const literal = isIP(host);
  if (literal) {
    if (isPrivateIp(host)) {
      throw new UnsafeUrlError('Scanning private or reserved IP addresses is not allowed');
    }
    return { address: host, family: literal === 6 ? 6 : 4 };
  }

  const addresses = await resolveHostname(host);
  if (addresses.length === 0) {
    throw new UnsafeUrlError(`Could not resolve hostname: ${host}`);
  }
  if (addresses.some((addr) => isPrivateIp(addr.address))) {
    throw new UnsafeUrlError('Hostname resolves to a private or reserved address');
  }

  const chosen = addresses[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}

/**
 * The lookup handed to the connection: it ignores the hostname and answers with
 * the address the guard already vetted, so no second resolution can happen.
 *
 * Two answer shapes have to be supported. Node calls a custom lookup with
 * `{ all: true }` when autoSelectFamily is on, which is the default from Node 20,
 * and then expects an array. Answering with the single-address form there makes
 * the socket layer reject the result with ERR_INVALID_IP_ADDRESS, which surfaces
 * as an unexplained "fetch failed" on every request.
 */
export function pinnedLookup(vetted: VettedAddress) {
  return (
    _hostname: string,
    options: { all?: boolean } | undefined,
    callback: (
      error: NodeJS.ErrnoException | null,
      addressOrList: string | LookupAddress[],
      family?: number
    ) => void
  ): void => {
    if (options && options.all) {
      callback(null, [{ address: vetted.address, family: vetted.family }]);
      return;
    }
    callback(null, vetted.address, vetted.family);
  };
}

/**
 * The name TLS verifies the certificate against. It stays the hostname the user
 * asked for, never the pinned address, and IP literals send no SNI at all.
 */
export function tlsServername(url: URL): string | undefined {
  const host = stripBrackets(url.hostname);
  if (url.protocol !== 'https:' || isIP(host)) return undefined;
  return host;
}

function pinnedAgent(url: URL, vetted: VettedAddress): Agent {
  return new Agent({
    connect: {
      lookup: pinnedLookup(vetted),
      servername: tlsServername(url),
    },
  });
}

/** Combine the per-hop timeout with the caller's overall budget, if it gave one. */
function hopSignal(timeoutMs: number, outer?: AbortSignal): AbortSignal {
  const perHop = AbortSignal.timeout(timeoutMs);
  return outer ? AbortSignal.any([outer, perHop]) : perHop;
}

/** Decode a response body using its declared charset, falling back to UTF-8. */
function decodeBody(buffer: Buffer, contentType: string): string {
  const fromHeader = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  const label = normalizeCharset(fromHeader ?? charsetFromMeta(buffer));
  if (label && label !== 'utf-8') {
    try {
      return new TextDecoder(label).decode(buffer);
    } catch {
      // unknown label, fall through to UTF-8
    }
  }
  return new TextDecoder('utf-8').decode(buffer);
}

/**
 * A page served without a charset parameter still declares one in its markup.
 * Reading it keeps shift_jis or windows-1251 pages from decoding as mojibake,
 * which would otherwise look like thin content rather than a decoding problem.
 */
function charsetFromMeta(buffer: Buffer): string | undefined {
  const head = buffer.subarray(0, 2048).toString('latin1');
  return head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i)?.[1];
}

function normalizeCharset(label: string | undefined): string | undefined {
  if (!label) return undefined;
  const lower = label.toLowerCase();
  return lower === 'utf8' ? 'utf-8' : lower;
}

/**
 * undici types its body as its own ReadableStream, which is structurally the
 * same as the one in lib.dom but not assignable to it, so the reader interface
 * is spelled out here rather than naming either concrete type.
 */
interface ByteStream {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    cancel(): Promise<void>;
  };
}

async function readCapped(
  body: ByteStream | null,
  maxBytes: number,
  onOverflow: 'throw' | 'truncate'
): Promise<{ buffer: Buffer; size: number; truncated: boolean }> {
  const reader = body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        if (onOverflow === 'throw') {
          throw new UpstreamError(
            `Page is too large to scan (over ${Math.round(maxBytes / 1024 / 1024)} MB of HTML)`
          );
        }
        truncated = true;
        break;
      }
      chunks.push(value);
    }
  }
  return { buffer: Buffer.concat(chunks), size, truncated };
}

export interface FetchResult {
  html: string;
  finalUrl: string;
  /**
   * Milliseconds for the final response alone: connect, request, and the whole
   * body. DNS resolution and the redirect hops before it are left out, because
   * the redirect check already charges for those hops.
   */
  loadTime: number;
  size: number;
  statusCode: number;
  headers: Record<string, string>;
  /** Every URL visited, starting with the requested one and ending at the final page. */
  redirectChain: string[];
}

export interface FetchOptions {
  /** Aborts the whole fetch, including every redirect hop. */
  signal?: AbortSignal;
}

/**
 * Fetch a page with SSRF-safe redirect handling, a timeout, and a size cap.
 * Every redirect hop resolves the new host and connects only to that address.
 */
export async function safeFetchPage(
  input: string,
  options: FetchOptions = {}
): Promise<FetchResult> {
  let url = normalizeUrl(input);
  const redirectChain: string[] = [url.href];

  for (let redirects = 0; ; redirects++) {
    const vetted = await assertPublicHost(url);
    const agent = pinnedAgent(url, vetted);
    const hopStart = Date.now();

    try {
      const response = await undiciFetch(url, {
        dispatcher: agent,
        redirect: 'manual',
        signal: hopSignal(FETCH_TIMEOUT_MS, options.signal),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new UpstreamError('Redirect response missing Location header');
        if (redirects >= MAX_REDIRECTS) throw new UpstreamError('Too many redirects');
        url = normalizeUrl(new URL(location, url).href);
        redirectChain.push(url.href);
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel();
        throw new UpstreamError(
          `Failed to fetch page: HTTP ${response.status} ${response.statusText}`.trim()
        );
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) {
        await response.body?.cancel();
        throw new UpstreamError(
          `URL did not return an HTML page (content-type: ${contentType.slice(0, 100)})`
        );
      }

      const { buffer, size } = await readCapped(response.body, MAX_RESPONSE_BYTES, 'throw');

      return {
        html: decodeBody(buffer, contentType),
        finalUrl: url.href,
        loadTime: Date.now() - hopStart,
        size,
        statusCode: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        redirectChain,
      };
    } finally {
      void agent.destroy().catch(() => undefined);
    }
  }
}

export interface ProbeResult {
  ok: boolean;
  /**
   * 'found' means the body was read, 'absent' means the server answered 404 or 410,
   * 'unavailable' means a timeout, a 429, a 5xx or a network error. A check must
   * never read 'unavailable' as "the file is not there".
   */
  outcome: ProbeOutcome;
  contentType?: string;
  text?: string;
  /** true when the body hit the byte cap, so directives further down were never read. */
  truncated?: boolean;
}

export interface ProbeOptions {
  /** Aborts the probe, including every redirect hop. */
  signal?: AbortSignal;
  /** Byte cap for the body. Larger for robots.txt than for the other files. */
  maxBytes?: number;
}

/** A 404 or a 410 is a real answer. Everything else means we could not read the file. */
export function outcomeForStatus(status: number): ProbeOutcome {
  return status === 404 || status === 410 ? 'absent' : 'unavailable';
}

/**
 * SSRF-safe lightweight GET for auxiliary resources such as robots.txt,
 * sitemap.xml, llms.txt, and favicon.ico. Never throws: every failure is
 * reported as an outcome the checks can describe honestly.
 */
export async function safeProbe(target: string, options: ProbeOptions = {}): Promise<ProbeResult> {
  const maxBytes = options.maxBytes ?? PROBE_MAX_BYTES;

  try {
    let url = normalizeUrl(target);

    for (let redirects = 0; redirects <= 3; redirects++) {
      const vetted = await assertPublicHost(url);
      const agent = pinnedAgent(url, vetted);

      try {
        const response = await undiciFetch(url, {
          dispatcher: agent,
          redirect: 'manual',
          signal: hopSignal(PROBE_TIMEOUT_MS, options.signal),
          headers: { 'User-Agent': USER_AGENT },
        });

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          await response.body?.cancel();
          if (!location) return { ok: false, outcome: 'unavailable' };
          url = normalizeUrl(new URL(location, url).href);
          continue;
        }

        if (!response.ok) {
          await response.body?.cancel();
          return { ok: false, outcome: outcomeForStatus(response.status) };
        }

        const contentType = response.headers.get('content-type') || '';
        const { buffer, truncated } = await readCapped(response.body, maxBytes, 'truncate');
        let text = decodeBody(buffer, contentType);
        if (truncated) {
          // Drop the partial last line so a half-read directive cannot parse as another one.
          const lastBreak = text.lastIndexOf('\n');
          if (lastBreak > 0) text = text.slice(0, lastBreak + 1);
        }

        return { ok: true, outcome: 'found', contentType, text, truncated };
      } finally {
        void agent.destroy().catch(() => undefined);
      }
    }
    return { ok: false, outcome: 'unavailable' };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

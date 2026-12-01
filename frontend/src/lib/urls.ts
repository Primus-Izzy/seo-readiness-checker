/**
 * The identity used to drop duplicates: scheme, host and path, ignoring a
 * trailing slash and the case of the host. Paths keep their case, because
 * /Pricing and /pricing are different pages on most servers.
 */
function dedupeKey(raw: string): string {
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
  } catch {
    return raw.toLowerCase();
  }
}

/** Split, trim, and drop duplicates so one slot is not burned scanning the same page twice. */
export function parseUrls(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[\s,]+/)) {
    const url = raw.trim();
    if (!url) continue;
    const key = dedupeKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

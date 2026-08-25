import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

const CORE_SCHEMA_TYPES = ['Organization', 'WebSite', 'WebPage', 'BreadcrumbList', 'LocalBusiness', 'Article'];

export function technicalChecks(ctx: ScanContext): CheckResult[] {
  const { $, isHttps, headers, redirectChain, site, schema } = ctx;
  const out: CheckResult[] = [];

  // HTTPS
  out.push(
    isHttps
      ? { id: 'https', status: 'pass', message: 'Page is served over HTTPS' }
      : { id: 'https', status: 'fail', message: 'Page is served over plain HTTP' }
  );

  // Mixed content
  if (!isHttps) {
    out.push({ id: 'mixed-content', status: 'info', message: 'Not applicable on an HTTP page' });
  } else {
    const insecure: string[] = [];
    $('img[src], script[src], iframe[src], video[src], audio[src], source[src], link[rel="stylesheet"][href]').each(
      (_, el) => {
        const url = ($(el).attr('src') || $(el).attr('href') || '').trim();
        if (/^http:\/\//i.test(url)) insecure.push(url);
      }
    );
    out.push(
      insecure.length === 0
        ? { id: 'mixed-content', status: 'pass', message: 'All subresources load over HTTPS' }
        : {
            id: 'mixed-content',
            status: 'fail',
            message: `${insecure.length} insecure http:// resource(s) will be blocked by browsers`,
            value: insecure.slice(0, 3).join(', '),
          }
    );
  }

  // HSTS
  const hsts = headers['strict-transport-security'];
  if (!isHttps) {
    out.push({ id: 'hsts', status: 'info', message: 'Not applicable on an HTTP page' });
  } else {
    out.push(
      hsts
        ? { id: 'hsts', status: 'pass', message: 'Strict-Transport-Security header is set', value: hsts }
        : { id: 'hsts', status: 'warning', message: 'No Strict-Transport-Security header' }
    );
  }

  // MIME sniffing
  const nosniff = headers['x-content-type-options']?.toLowerCase();
  out.push(
    nosniff?.includes('nosniff')
      ? { id: 'content-type-options', status: 'pass', message: 'X-Content-Type-Options is set to nosniff' }
      : { id: 'content-type-options', status: 'warning', message: 'No X-Content-Type-Options: nosniff header' }
  );

  // Compression
  const encoding = headers['content-encoding']?.toLowerCase();
  if (encoding && /(gzip|br|zstd|deflate)/.test(encoding)) {
    out.push({ id: 'compression', status: 'pass', message: `HTML is compressed with ${encoding}`, value: encoding });
  } else {
    out.push({
      id: 'compression',
      status: 'warning',
      message: 'HTML response is not compressed',
    });
  }

  // Redirect chain
  const hops = Math.max(0, redirectChain.length - 1);
  if (hops === 0) {
    out.push({ id: 'redirects', status: 'pass', message: 'No redirects before the final page' });
  } else if (hops === 1) {
    out.push({
      id: 'redirects',
      status: 'pass',
      message: 'One redirect, which is normal for canonical host or protocol handling',
      value: redirectChain.join(' -> '),
    });
  } else if (hops <= 3) {
    out.push({
      id: 'redirects',
      status: 'warning',
      message: `${hops} redirects before the final page`,
      value: redirectChain.join(' -> '),
    });
  } else {
    out.push({
      id: 'redirects',
      status: 'fail',
      message: `${hops} redirects before the final page, which wastes crawl budget`,
      value: redirectChain.join(' -> '),
    });
  }

  // Favicon
  const declared = $('link[rel]')
    .filter((_, el) => /(^|\s)(shortcut\s+)?icon(\s|$)|apple-touch-icon/i.test($(el).attr('rel') || ''))
    .first()
    .attr('href');
  if (declared) {
    out.push({ id: 'favicon', status: 'pass', message: 'Favicon is declared in the HTML', value: declared });
  } else if (site.faviconFallback) {
    out.push({ id: 'favicon', status: 'pass', message: 'Favicon served at /favicon.ico', value: '/favicon.ico' });
  } else {
    out.push({ id: 'favicon', status: 'warning', message: 'No favicon declared in HTML or found at /favicon.ico' });
  }

  // Structured data
  if (schema.blockCount === 0) {
    out.push({ id: 'structured-data', status: 'fail', message: 'No JSON-LD structured data found' });
  } else if (schema.invalidCount > 0) {
    out.push({
      id: 'structured-data',
      status: 'warning',
      message: `${schema.blockCount} JSON-LD block(s) found, but ${schema.invalidCount} contain invalid JSON`,
      value: schema.types.join(', '),
    });
  } else {
    out.push({
      id: 'structured-data',
      status: 'pass',
      message: `${schema.blockCount} valid JSON-LD block(s)`,
      value: schema.types.join(', '),
    });
  }

  // Core schema types
  const core = schema.types.filter((t) => CORE_SCHEMA_TYPES.includes(t));
  if (schema.blockCount === 0) {
    out.push({ id: 'schema-core-types', status: 'fail', message: 'No schema types declared' });
  } else if (core.length > 0) {
    out.push({
      id: 'schema-core-types',
      status: 'pass',
      message: `Core schema types present: ${core.join(', ')}`,
      value: core.join(', '),
    });
  } else {
    out.push({
      id: 'schema-core-types',
      status: 'warning',
      message: 'Schema is present but none of the core site or page types are declared',
      value: schema.types.join(', '),
    });
  }

  return out;
}

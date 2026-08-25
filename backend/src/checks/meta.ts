import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

function normalizeForCompare(url: URL): string {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return `${url.hostname.replace(/^www\./i, '').toLowerCase()}${path.toLowerCase()}`;
}

export function metaChecks(ctx: ScanContext): CheckResult[] {
  const { $, pageUrl } = ctx;
  const out: CheckResult[] = [];

  // Title
  const titleEls = $('head title');
  const title = titleEls.first().text().trim();
  if (!title) {
    out.push({ id: 'title', status: 'fail', message: 'No page title found' });
  } else if (title.length < 30 || title.length > 60) {
    out.push({
      id: 'title',
      status: 'warning',
      message: `Title is ${title.length} characters. Aim for 30 to 60 so it is not truncated in results.`,
      value: title,
    });
  } else {
    out.push({
      id: 'title',
      status: 'pass',
      message: `Title is ${title.length} characters, within the ideal range`,
      value: title,
    });
  }

  out.push(
    titleEls.length > 1
      ? {
          id: 'title-single',
          status: 'fail',
          message: `${titleEls.length} title tags found. Search engines will pick one unpredictably.`,
          value: titleEls.length,
        }
      : { id: 'title-single', status: 'pass', message: 'Exactly one title tag' }
  );

  // Description
  const descEls = $('meta[name="description"]');
  const description = descEls.first().attr('content')?.trim();
  if (!description) {
    out.push({ id: 'description', status: 'fail', message: 'No meta description found' });
  } else if (descEls.length > 1) {
    out.push({
      id: 'description',
      status: 'warning',
      message: `${descEls.length} meta descriptions found. Keep only one.`,
      value: description,
    });
  } else if (description.length < 120 || description.length > 160) {
    out.push({
      id: 'description',
      status: 'warning',
      message: `Description is ${description.length} characters. Aim for 120 to 160.`,
      value: description,
    });
  } else {
    out.push({
      id: 'description',
      status: 'pass',
      message: `Description is ${description.length} characters, within the ideal range`,
      value: description,
    });
  }

  // Viewport
  const viewport = $('meta[name="viewport"]').first().attr('content')?.trim();
  if (!viewport) {
    out.push({ id: 'viewport', status: 'fail', message: 'No viewport meta tag. The page will not adapt to mobile screens.' });
  } else {
    const lower = viewport.toLowerCase();
    const blocksZoom = /user-scalable\s*=\s*(no|0)/.test(lower) || /maximum-scale\s*=\s*(1(\.0+)?|0)\b/.test(lower);
    const hasDeviceWidth = lower.includes('width=device-width');
    if (blocksZoom) {
      out.push({
        id: 'viewport',
        status: 'warning',
        message: 'Viewport blocks zooming, which fails accessibility guidance',
        value: viewport,
      });
    } else if (!hasDeviceWidth) {
      out.push({
        id: 'viewport',
        status: 'warning',
        message: 'Viewport does not set width=device-width',
        value: viewport,
      });
    } else {
      out.push({ id: 'viewport', status: 'pass', message: 'Viewport is configured for mobile', value: viewport });
    }
  }

  // Canonical
  const canonicalEls = $('link[rel="canonical"]');
  const canonicalHref = canonicalEls.first().attr('href')?.trim();
  let canonicalUrl: URL | null = null;
  if (canonicalHref) {
    try {
      canonicalUrl = new URL(canonicalHref, pageUrl);
    } catch {
      canonicalUrl = null;
    }
  }

  if (canonicalEls.length > 1) {
    out.push({
      id: 'canonical',
      status: 'fail',
      message: `${canonicalEls.length} canonical tags found. Conflicting canonicals are ignored by search engines.`,
      value: canonicalEls.length,
    });
  } else if (!canonicalHref) {
    out.push({ id: 'canonical', status: 'warning', message: 'No canonical URL declared' });
  } else if (!canonicalUrl) {
    out.push({
      id: 'canonical',
      status: 'fail',
      message: 'Canonical URL is not a valid address',
      value: canonicalHref,
    });
  } else if (!/^https?:\/\//i.test(canonicalHref)) {
    out.push({
      id: 'canonical',
      status: 'warning',
      message: 'Canonical is a relative URL. Use the full absolute address.',
      value: canonicalHref,
    });
  } else {
    out.push({ id: 'canonical', status: 'pass', message: 'Canonical URL is present', value: canonicalHref });
  }

  // Canonical target
  if (!canonicalUrl) {
    out.push({ id: 'canonical-self', status: 'info', message: 'No canonical to evaluate' });
  } else if (normalizeForCompare(canonicalUrl) === normalizeForCompare(pageUrl)) {
    out.push({ id: 'canonical-self', status: 'pass', message: 'Canonical points at this page' });
  } else {
    out.push({
      id: 'canonical-self',
      status: 'warning',
      message: 'Canonical points at a different URL, so this page will not be indexed on its own',
      value: canonicalUrl.href,
    });
  }

  // Robots meta
  const robotsContent = $('meta[name="robots"], meta[name="googlebot"]')
    .map((_, el) => $(el).attr('content') || '')
    .get()
    .join(', ')
    .toLowerCase();
  if (!robotsContent) {
    out.push({ id: 'robots-meta', status: 'pass', message: 'No robots meta tag, so the page defaults to index, follow' });
  } else if (robotsContent.includes('noindex')) {
    out.push({
      id: 'robots-meta',
      status: 'fail',
      message: 'Robots meta tag contains noindex, which keeps this page out of search results',
      value: robotsContent,
    });
  } else if (robotsContent.includes('nofollow')) {
    out.push({
      id: 'robots-meta',
      status: 'warning',
      message: 'Robots meta tag contains nofollow, so links on this page pass no signals',
      value: robotsContent,
    });
  } else {
    out.push({ id: 'robots-meta', status: 'pass', message: 'Robots meta tag allows indexing', value: robotsContent });
  }

  // Language
  const lang = $('html').attr('lang')?.trim();
  out.push(
    lang
      ? { id: 'lang', status: 'pass', message: `Language declared as "${lang}"`, value: lang }
      : { id: 'lang', status: 'warning', message: 'No lang attribute on the html element' }
  );

  // Charset
  const charset =
    $('meta[charset]').attr('charset') ||
    $('meta[http-equiv]')
      .filter((_, el) => ($(el).attr('http-equiv') || '').toLowerCase() === 'content-type')
      .attr('content');
  out.push(
    charset && charset.toLowerCase().includes('utf-8')
      ? { id: 'charset', status: 'pass', message: 'UTF-8 encoding declared', value: charset }
      : { id: 'charset', status: 'warning', message: 'No UTF-8 charset declaration found' }
  );

  // Meta keywords
  const keywords = $('meta[name="keywords"]').first().attr('content')?.trim();
  out.push(
    keywords
      ? {
          id: 'meta-keywords',
          status: 'warning',
          message: 'Meta keywords tag is present. It carries no ranking value and reveals your targeting.',
          value: keywords,
        }
      : { id: 'meta-keywords', status: 'pass', message: 'No obsolete meta keywords tag' }
  );

  return out;
}

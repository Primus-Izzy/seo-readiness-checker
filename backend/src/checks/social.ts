import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

export function socialChecks(ctx: ScanContext): CheckResult[] {
  const { $ } = ctx;
  const out: CheckResult[] = [];

  const og = (prop: string): string | undefined =>
    $(`meta[property="og:${prop}"]`).first().attr('content')?.trim() ||
    $(`meta[name="og:${prop}"]`).first().attr('content')?.trim();

  const tw = (name: string): string | undefined =>
    $(`meta[name="twitter:${name}"]`).first().attr('content')?.trim() ||
    $(`meta[property="twitter:${name}"]`).first().attr('content')?.trim();

  const simple = (id: string, value: string | undefined, label: string): CheckResult =>
    value
      ? { id, status: 'pass', message: `${label} is set`, value }
      : { id, status: 'fail', message: `${label} is missing` };

  out.push(simple('og-title', og('title'), 'og:title'));
  out.push(simple('og-description', og('description'), 'og:description'));

  const ogImage = og('image');
  out.push(simple('og-image', ogImage, 'og:image'));

  if (!ogImage) {
    out.push({ id: 'og-image-absolute', status: 'info', message: 'No og:image to evaluate' });
  } else if (/^https?:\/\//i.test(ogImage)) {
    out.push({ id: 'og-image-absolute', status: 'pass', message: 'og:image uses an absolute URL' });
  } else {
    out.push({
      id: 'og-image-absolute',
      status: 'fail',
      message: 'og:image is a relative path, so most platforms will not render a preview image',
      value: ogImage,
    });
  }

  out.push(simple('og-url', og('url'), 'og:url'));
  out.push(simple('og-type', og('type'), 'og:type'));

  const card = tw('card');
  out.push(
    card
      ? { id: 'twitter-card', status: 'pass', message: `Twitter card type is "${card}"`, value: card }
      : { id: 'twitter-card', status: 'fail', message: 'twitter:card is missing' }
  );

  // X falls back to Open Graph when the twitter-specific tag is absent, so a
  // present og equivalent softens these to a warning rather than a failure.
  const fallback = (id: string, value: string | undefined, ogValue: string | undefined, label: string): CheckResult => {
    if (value) return { id, status: 'pass', message: `${label} is set`, value };
    if (ogValue) {
      return {
        id,
        status: 'warning',
        message: `${label} is missing, but the Open Graph equivalent will be used as a fallback`,
      };
    }
    return { id, status: 'fail', message: `${label} is missing and there is no Open Graph fallback` };
  };

  out.push(fallback('twitter-title', tw('title'), og('title'), 'twitter:title'));
  out.push(fallback('twitter-description', tw('description'), og('description'), 'twitter:description'));
  out.push(fallback('twitter-image', tw('image'), ogImage, 'twitter:image'));

  return out;
}

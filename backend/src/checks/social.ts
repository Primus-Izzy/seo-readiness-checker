import type { CheckResult } from '../types/seo.js';
import { metaElements, type ScanContext } from './context.js';

type Dom = ScanContext['$'];

/** The four card types X still renders. Anything else produces no card at all. */
const TWITTER_CARDS = new Set(['summary', 'summary_large_image', 'app', 'player']);

/**
 * The og:type values a platform will recognise: the Open Graph protocol's own
 * vocabulary plus the object types Facebook documents on top of it. "product"
 * is what Shopify and WooCommerce emit on every product page, so leaving it out
 * flagged valid markup on most stores.
 */
const OG_TYPES = new Set([
  'website',
  'article',
  'book',
  'profile',
  'music.song',
  'music.album',
  'music.playlist',
  'music.radio_station',
  'video.movie',
  'video.episode',
  'video.tv_show',
  'video.other',
  'product',
  'product.group',
  'product.item',
  'place',
  'business.business',
  'books.author',
  'books.book',
  'books.genre',
  'fitness.course',
  'game.achievement',
  'restaurant.menu',
  'restaurant.menu_item',
  'restaurant.menu_section',
  'restaurant.restaurant',
]);

/**
 * Social tags are written on either property or name, and HTML matches the value
 * case insensitively while the selector engine compares it literally, so filter on
 * the lowercased attribute. The first matching tag in document order wins.
 */
function metaContent($: Dom, key: string): string | undefined {
  const match = metaElements($).find((el) => {
    const property = (el.attribs.property ?? '').trim().toLowerCase();
    const name = (el.attribs.name ?? '').trim().toLowerCase();
    return property === key || name === key;
  });
  return match?.attribs.content?.trim() || undefined;
}

/** How usable an og:image is as a preview, which both image checks read. */
type OgImageForm = 'none' | 'absolute' | 'protocol-relative' | 'relative';

function ogImageForm(value: string | undefined): OgImageForm {
  if (!value) return 'none';
  if (/^https?:\/\//i.test(value)) return 'absolute';
  if (value.startsWith('//')) return 'protocol-relative';
  return 'relative';
}

export function socialChecks(ctx: ScanContext): CheckResult[] {
  const { $, pageUrl } = ctx;
  const out: CheckResult[] = [];

  const og = (prop: string): string | undefined => metaContent($, `og:${prop}`);
  const tw = (name: string): string | undefined => metaContent($, `twitter:${name}`);

  const simple = (id: string, value: string | undefined, label: string): CheckResult =>
    value
      ? { id, status: 'pass', message: `${label} is set`, value }
      : { id, status: 'fail', message: `${label} is missing` };

  out.push(simple('og-title', og('title'), 'og:title'));
  out.push(simple('og-description', og('description'), 'og:description'));

  const ogImage = og('image');
  out.push(simple('og-image', ogImage, 'og:image'));

  const imageForm = ogImageForm(ogImage);
  if (imageForm === 'none') {
    out.push({ id: 'og-image-absolute', status: 'info', message: 'No og:image to evaluate' });
  } else if (imageForm === 'absolute') {
    out.push({ id: 'og-image-absolute', status: 'pass', message: 'og:image uses an absolute URL' });
  } else if (imageForm === 'protocol-relative') {
    out.push({
      id: 'og-image-absolute',
      status: 'warning',
      message: `og:image omits the scheme, so it reads as ${pageUrl.protocol}${ogImage}. Write the https:// address in full.`,
      value: ogImage,
    });
  } else {
    out.push({
      id: 'og-image-absolute',
      status: 'fail',
      message: 'og:image is a relative path, so most platforms will not render a preview image',
      value: ogImage,
    });
  }

  // A relative og:image renders nothing, so it cannot serve as the twitter:image
  // fallback either. Both image checks read this one verdict.
  const usableOgImage = imageForm === 'absolute' || imageForm === 'protocol-relative';

  out.push(simple('og-url', og('url'), 'og:url'));

  const ogType = og('type');
  if (!ogType) {
    out.push({ id: 'og-type', status: 'fail', message: 'og:type is missing' });
  } else if (OG_TYPES.has(ogType.toLowerCase())) {
    out.push({ id: 'og-type', status: 'pass', message: 'og:type is set', value: ogType });
  } else {
    out.push({
      id: 'og-type',
      status: 'warning',
      message: `og:type "${ogType}" is not an Open Graph type. Use website for a page or article for a post.`,
      value: ogType,
    });
  }

  const card = tw('card');
  if (!card) {
    out.push({ id: 'twitter-card', status: 'fail', message: 'twitter:card is missing' });
  } else if (TWITTER_CARDS.has(card.toLowerCase())) {
    out.push({
      id: 'twitter-card',
      status: 'pass',
      message: `Twitter card type is "${card}"`,
      value: card,
    });
  } else {
    out.push({
      id: 'twitter-card',
      status: 'warning',
      message: `twitter:card "${card}" is not a card type, so no card is shown. Use summary, summary_large_image, app, or player.`,
      value: card,
    });
  }

  // X falls back to Open Graph when the twitter-specific tag is absent, so a
  // usable og equivalent softens these to a warning rather than a failure.
  const fallback = (
    id: string,
    value: string | undefined,
    ogUsable: boolean,
    label: string,
    noFallbackReason = 'and there is no Open Graph fallback'
  ): CheckResult => {
    if (value) return { id, status: 'pass', message: `${label} is set`, value };
    if (ogUsable) {
      return {
        id,
        status: 'warning',
        message: `${label} is missing, but the Open Graph equivalent will be used as a fallback`,
      };
    }
    return { id, status: 'fail', message: `${label} is missing ${noFallbackReason}` };
  };

  out.push(fallback('twitter-title', tw('title'), Boolean(og('title')), 'twitter:title'));
  out.push(
    fallback(
      'twitter-description',
      tw('description'),
      Boolean(og('description')),
      'twitter:description'
    )
  );
  out.push(
    fallback(
      'twitter-image',
      tw('image'),
      usableOgImage,
      'twitter:image',
      ogImage
        ? 'and the og:image fallback is a relative path that no platform will resolve'
        : 'and there is no Open Graph fallback'
    )
  );

  return out;
}

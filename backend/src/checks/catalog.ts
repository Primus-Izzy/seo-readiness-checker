import type { CategoryId, CheckDefinition } from '../types/seo.js';

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  meta: 'Meta & Indexing',
  social: 'Social Sharing',
  content: 'Content',
  crawlability: 'Crawlability',
  technical: 'Technical',
  performance: 'Performance',
  geo: 'AI Search (GEO/AEO)',
  accessibility: 'Accessibility',
};

export const CATEGORY_ORDER: CategoryId[] = [
  'meta',
  'content',
  'crawlability',
  'technical',
  'geo',
  'social',
  'performance',
  'accessibility',
];

/**
 * Every check the scanner can report, with its weight and remediation advice.
 * Check functions return only { id, status, message, value }; this table
 * supplies everything else, and also powers the public /api/checks catalog.
 */
export const CHECK_DEFS: Record<string, CheckDefinition> = {
  // ---------------------------------------------------------------- meta
  title: {
    label: 'Page Title',
    category: 'meta',
    weight: 5,
    fix: 'Write a unique title of 30 to 60 characters that names the page topic and the brand.',
  },
  'title-single': {
    label: 'Single Title Tag',
    category: 'meta',
    weight: 2,
    fix: 'Keep exactly one <title> element in the document head. Remove the duplicates.',
  },
  description: {
    label: 'Meta Description',
    category: 'meta',
    weight: 5,
    fix: 'Add a meta description of 120 to 160 characters that summarises the page and invites the click.',
  },
  viewport: {
    label: 'Viewport',
    category: 'meta',
    weight: 4,
    fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> and allow users to zoom.',
  },
  canonical: {
    label: 'Canonical URL',
    category: 'meta',
    weight: 4,
    fix: 'Declare one absolute canonical URL with <link rel="canonical" href="https://..."> to consolidate duplicates.',
  },
  'canonical-self': {
    label: 'Canonical Target',
    category: 'meta',
    weight: 2,
    fix: 'Point the canonical at this page unless you deliberately want another URL indexed instead.',
  },
  'robots-meta': {
    label: 'Robots Meta Tag',
    category: 'meta',
    weight: 5,
    fix: 'Remove noindex from the robots meta tag so search engines can index this page.',
  },
  lang: {
    label: 'Language Declaration',
    category: 'meta',
    weight: 3,
    fix: 'Set the page language with <html lang="en"> (or the matching code) so engines and screen readers know it.',
  },
  charset: {
    label: 'Character Encoding',
    category: 'meta',
    weight: 3,
    fix: 'Declare <meta charset="utf-8"> as the first element in the head.',
  },
  'meta-keywords': {
    label: 'Meta Keywords',
    category: 'meta',
    weight: 1,
    fix: 'Remove the meta keywords tag. Search engines ignore it and it exposes your keyword targeting.',
  },

  // -------------------------------------------------------------- social
  'og-title': {
    label: 'OG Title',
    category: 'social',
    weight: 2,
    fix: 'Add <meta property="og:title"> so shared links show a headline instead of a bare URL.',
  },
  'og-description': {
    label: 'OG Description',
    category: 'social',
    weight: 2,
    fix: 'Add <meta property="og:description"> with a one sentence summary for social previews.',
  },
  'og-image': {
    label: 'OG Image',
    category: 'social',
    weight: 3,
    fix: 'Add <meta property="og:image"> pointing at an absolute image URL of at least 1200x630 pixels.',
  },
  'og-image-absolute': {
    label: 'OG Image URL Format',
    category: 'social',
    weight: 2,
    fix: 'Use a full https:// URL for og:image. Relative paths are not resolved by most social platforms.',
  },
  'og-url': {
    label: 'OG URL',
    category: 'social',
    weight: 1,
    fix: 'Add <meta property="og:url"> with the canonical address of the page.',
  },
  'og-type': {
    label: 'OG Type',
    category: 'social',
    weight: 1,
    fix: 'Add <meta property="og:type">, usually "website" for landing pages or "article" for posts.',
  },
  'twitter-card': {
    label: 'Twitter Card',
    category: 'social',
    weight: 2,
    fix: 'Add <meta name="twitter:card" content="summary_large_image"> for richer previews on X.',
  },
  'twitter-title': {
    label: 'Twitter Title',
    category: 'social',
    weight: 1,
    fix: 'Add <meta name="twitter:title">, or rely on og:title if you prefer a single source.',
  },
  'twitter-description': {
    label: 'Twitter Description',
    category: 'social',
    weight: 1,
    fix: 'Add <meta name="twitter:description"> for the preview summary on X.',
  },
  'twitter-image': {
    label: 'Twitter Image',
    category: 'social',
    weight: 2,
    fix: 'Add <meta name="twitter:image"> with an absolute image URL.',
  },

  // ------------------------------------------------------------- content
  h1: {
    label: 'H1 Heading',
    category: 'content',
    weight: 5,
    fix: 'Use exactly one H1 that states what the page is about.',
  },
  'heading-structure': {
    label: 'Heading Structure',
    category: 'content',
    weight: 3,
    fix: 'Break the page into sections with H2 subheadings under a single H1.',
  },
  'word-count': {
    label: 'Content Length',
    category: 'content',
    weight: 4,
    fix: 'Add substantive copy. Pages with under 300 words rarely satisfy a search intent on their own.',
  },
  'text-ratio': {
    label: 'Text to HTML Ratio',
    category: 'content',
    weight: 1,
    fix: 'Reduce markup bloat or add real content so text is a healthier share of the page weight.',
  },
  'internal-links': {
    label: 'Internal Linking',
    category: 'content',
    weight: 3,
    fix: 'Link to related pages on your own site so crawlers can discover them and share ranking signals.',
  },
  'anchor-quality': {
    label: 'Anchor Text Quality',
    category: 'content',
    weight: 2,
    fix: 'Replace empty or vague anchors such as "click here" with wording that describes the destination.',
  },

  // -------------------------------------------------------- crawlability
  'robots-txt': {
    label: 'robots.txt',
    category: 'crawlability',
    weight: 4,
    fix: 'Publish /robots.txt and make sure it does not disallow the paths you want indexed.',
  },
  sitemap: {
    label: 'XML Sitemap',
    category: 'crawlability',
    weight: 4,
    fix: 'Publish an XML sitemap and reference it from robots.txt with a Sitemap: line.',
  },
  'x-robots-tag': {
    label: 'X-Robots-Tag Header',
    category: 'crawlability',
    weight: 5,
    fix: 'Remove noindex from the X-Robots-Tag response header. It blocks indexing even when the HTML looks fine.',
  },
  hreflang: {
    label: 'Hreflang',
    category: 'crawlability',
    weight: 2,
    fix: 'For multi language sites, add reciprocal hreflang links plus an x-default entry.',
  },

  // ----------------------------------------------------------- technical
  https: {
    label: 'HTTPS',
    category: 'technical',
    weight: 5,
    fix: 'Serve the site over HTTPS and redirect all HTTP traffic to it.',
  },
  'mixed-content': {
    label: 'Mixed Content',
    category: 'technical',
    weight: 4,
    fix: 'Change every http:// asset reference to https://. Browsers block insecure subresources.',
  },
  hsts: {
    label: 'HSTS Header',
    category: 'technical',
    weight: 2,
    fix: 'Send Strict-Transport-Security so browsers use HTTPS on every later visit.',
  },
  'content-type-options': {
    label: 'MIME Sniffing Protection',
    category: 'technical',
    weight: 1,
    fix: 'Send X-Content-Type-Options: nosniff to stop browsers guessing content types.',
  },
  compression: {
    label: 'Response Compression',
    category: 'technical',
    weight: 3,
    fix: 'Enable gzip or brotli compression on HTML responses to cut transfer size.',
  },
  redirects: {
    label: 'Redirect Chain',
    category: 'technical',
    weight: 2,
    fix: 'Point links and the canonical at the final URL so visitors and crawlers skip the extra hops.',
  },
  favicon: {
    label: 'Favicon',
    category: 'technical',
    weight: 2,
    fix: 'Add a favicon with <link rel="icon"> or serve one at /favicon.ico.',
  },
  'structured-data': {
    label: 'Structured Data',
    category: 'technical',
    weight: 4,
    fix: 'Add valid JSON-LD schema so engines can build rich results from your page.',
  },
  'schema-core-types': {
    label: 'Core Schema Types',
    category: 'technical',
    weight: 2,
    fix: 'Describe the site and page with Organization, WebSite, or BreadcrumbList schema.',
  },

  // --------------------------------------------------------- performance
  'response-time': {
    label: 'Server Response Time',
    category: 'performance',
    weight: 4,
    fix: 'Cut server response time below one second with caching, a CDN, or faster backend queries.',
  },
  'html-size': {
    label: 'HTML Size',
    category: 'performance',
    weight: 3,
    fix: 'Trim the HTML payload. Large documents delay first paint on slow connections.',
  },
  'render-blocking': {
    label: 'Render Blocking Resources',
    category: 'performance',
    weight: 2,
    fix: 'Add defer or async to head scripts and inline only the styles needed for the first screen.',
  },
  'dom-size': {
    label: 'DOM Size',
    category: 'performance',
    weight: 1,
    fix: 'Reduce the number of DOM elements. Very large trees slow down layout and scripting.',
  },
  'image-dimensions': {
    label: 'Image Dimensions',
    category: 'performance',
    weight: 2,
    fix: 'Set width and height (or CSS aspect-ratio) on images so the layout does not shift while they load.',
  },

  // ----------------------------------------------------------------- geo
  'llms-txt': {
    label: 'llms.txt',
    category: 'geo',
    weight: 3,
    fix: 'Publish /llms.txt describing your site and key pages so AI assistants can orient themselves quickly.',
  },
  'ai-crawler-access': {
    label: 'AI Crawler Access',
    category: 'geo',
    weight: 4,
    fix: 'Allow the AI crawlers you want citations from in robots.txt, or accept that those engines cannot quote you.',
  },
  'answer-schema': {
    label: 'Answer Schema',
    category: 'geo',
    weight: 3,
    fix: 'Mark up questions with FAQPage, QAPage, or HowTo schema so answer engines can lift them directly.',
  },
  'author-eeat': {
    label: 'Author & Publisher Signals',
    category: 'geo',
    weight: 3,
    fix: 'Name the author and publisher in schema or a visible byline. Answer engines favour attributable sources.',
  },
  'content-freshness': {
    label: 'Content Freshness',
    category: 'geo',
    weight: 2,
    fix: 'Publish datePublished and dateModified so engines can tell how current the answer is.',
  },
  'concise-answer': {
    label: 'Direct Answer Opening',
    category: 'geo',
    weight: 2,
    fix: 'Open with a direct 40 to 320 character answer to the page question before the supporting detail.',
  },
  'question-headings': {
    label: 'Question Headings',
    category: 'geo',
    weight: 2,
    fix: 'Phrase some subheadings as the questions readers actually ask, then answer them immediately below.',
  },
  'semantic-structure': {
    label: 'Semantic HTML',
    category: 'geo',
    weight: 2,
    fix: 'Wrap the page in main, article, header, nav, and footer landmarks so parsers can find the real content.',
  },
  'extractable-blocks': {
    label: 'Extractable Blocks',
    category: 'geo',
    weight: 1,
    fix: 'Use lists and tables for steps, comparisons, and specifications. Answer engines quote them readily.',
  },
  citations: {
    label: 'Outbound Citations',
    category: 'geo',
    weight: 2,
    fix: 'Cite the sources behind your claims with outbound links. It is a trust signal for both readers and models.',
  },

  // ------------------------------------------------------- accessibility
  'image-alt': {
    label: 'Image Alt Text',
    category: 'accessibility',
    weight: 3,
    fix: 'Give every meaningful image descriptive alt text, and use alt="" for decorative images.',
  },
  'heading-order': {
    label: 'Heading Order',
    category: 'accessibility',
    weight: 2,
    fix: 'Do not skip heading levels. Follow an H2 with an H3 rather than jumping straight to H4.',
  },
  'form-labels': {
    label: 'Form Labels',
    category: 'accessibility',
    weight: 2,
    fix: 'Give every input a <label for="..."> or an aria-label so its purpose is announced.',
  },
  'table-headers': {
    label: 'Table Headers',
    category: 'accessibility',
    weight: 1,
    fix: 'Use <th> cells for table headers so screen readers can associate data with its column.',
  },
  'iframe-title': {
    label: 'Iframe Titles',
    category: 'accessibility',
    weight: 1,
    fix: 'Add a title attribute to every iframe describing the embedded content.',
  },
};

export const CHECK_IDS = Object.keys(CHECK_DEFS);

import http from 'node:http';
import https from 'node:https';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

/**
 * A fixture web: realistic pages for a dozen hosts, all served from one
 * documentation-range address that the end-to-end runner aliases onto the
 * loopback interface of a private network namespace. The scanner's SSRF guard
 * refuses loopback on purpose; 203.0.113.0/24 is not private, so the guard runs
 * unmodified and the only seam used is the test resolver that already exists.
 */
export const FIXTURE_ADDRESS = '203.0.113.10';
/** Aliased too, with nothing listening, so a connection to it is refused. */
export const REFUSING_ADDRESS = '203.0.113.11';

interface Reply {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
  /** Compress the body with gzip and say so. */
  gzip?: boolean;
  /** Wait before answering. */
  delayMs?: number;
  /** Never answer at all. */
  hang?: boolean;
}

type Site = Record<string, Reply | ((secure: boolean) => Reply)>;

/** An ISO timestamp this many days ago, so freshness verdicts never expire. */
export function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

const HTML = { 'content-type': 'text/html; charset=UTF-8' };
const SECURITY = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
};
const TEXT = { 'content-type': 'text/plain; charset=utf-8' };
const XML = { 'content-type': 'application/xml; charset=utf-8' };
const ICON: Reply = {
  headers: { 'content-type': 'image/x-icon' },
  body: Buffer.from([0, 0, 1, 0, 1, 0]),
};

function page(body: string, extra: Record<string, string> = {}, gzip = true): Reply {
  return { headers: { ...HTML, ...SECURITY, server: 'nginx', ...extra }, body, gzip };
}

function urlset(...locs: string[]): Reply {
  const urls = locs.map((loc) => `  <url><loc>${loc}</loc></url>`).join('\n');
  return {
    headers: XML,
    body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  };
}

const PUBLISHED = isoDaysAgo(40);
const MODIFIED = isoDaysAgo(12);

/* ------------------------------------------------------------------ *
 * blog.fixture.test: a WordPress post with a Yoast-style schema graph
 * ------------------------------------------------------------------ */

const BLOG_URL = 'https://blog.fixture.test/2026/11/how-to-brew-pour-over-coffee/';

export const BLOG_POST = `<!DOCTYPE html>
<html lang="en-US">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>How to Brew Pour-Over Coffee at Home | Slow Morning Coffee</title>
<meta name="description" content="A step by step pour-over method for one cup: the ratio, the grind, the water temperature and a four minute pour that makes clean, sweet coffee.">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
<link rel="canonical" href="${BLOG_URL}">
<meta property="og:locale" content="en_US">
<meta property="og:type" content="article">
<meta property="og:title" content="How to Brew Pour-Over Coffee at Home">
<meta property="og:description" content="The ratio, grind and four minute pour behind a clean cup.">
<meta property="og:url" content="${BLOG_URL}">
<meta property="og:site_name" content="Slow Morning Coffee">
<meta property="article:published_time" content="${PUBLISHED}">
<meta property="article:modified_time" content="${MODIFIED}">
<meta property="og:image" content="https://blog.fixture.test/wp-content/uploads/2026/11/pour-over.jpg">
<meta name="author" content="Maya Okafor">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="How to Brew Pour-Over Coffee at Home">
<meta name="twitter:description" content="The ratio, grind and four minute pour behind a clean cup.">
<meta name="twitter:image" content="https://blog.fixture.test/wp-content/uploads/2026/11/pour-over.jpg">
<script type="application/ld+json" class="yoast-schema-graph">{"@context":"https://schema.org","@graph":[{"@type":"Article","@id":"${BLOG_URL}#article","isPartOf":{"@id":"${BLOG_URL}"},"author":{"name":"Maya Okafor","@id":"https://blog.fixture.test/#/schema/person/maya"},"headline":"How to Brew Pour-Over Coffee at Home","datePublished":"${PUBLISHED}","dateModified":"${MODIFIED}","mainEntityOfPage":{"@id":"${BLOG_URL}"},"publisher":{"@id":"https://blog.fixture.test/#organization"},"inLanguage":"en-US"},{"@type":"WebPage","@id":"${BLOG_URL}","url":"${BLOG_URL}","name":"How to Brew Pour-Over Coffee at Home","breadcrumb":{"@id":"${BLOG_URL}#breadcrumb"}},{"@type":"BreadcrumbList","@id":"${BLOG_URL}#breadcrumb","itemListElement":[{"@type":"ListItem","position":1,"name":"Home","item":"https://blog.fixture.test/"},{"@type":"ListItem","position":2,"name":"How to Brew Pour-Over Coffee at Home"}]},{"@type":"WebSite","@id":"https://blog.fixture.test/#website","url":"https://blog.fixture.test/","name":"Slow Morning Coffee"},{"@type":"Organization","@id":"https://blog.fixture.test/#organization","name":"Slow Morning Coffee","url":"https://blog.fixture.test/"},{"@type":"Person","@id":"https://blog.fixture.test/#/schema/person/maya","name":"Maya Okafor"}]}</script>
<link rel='stylesheet' id='wp-block-library-css' href='https://blog.fixture.test/wp-includes/css/dist/block-library/style.min.css?ver=6.4.2' media='all' />
<link rel='stylesheet' id='twentytwentyfour-css' href='https://blog.fixture.test/wp-content/themes/twentytwentyfour/style.css?ver=1.0' media='all' />
<script src='https://blog.fixture.test/wp-includes/js/jquery/jquery.min.js?ver=3.7.1' id='jquery-core-js'></script>
<link rel="icon" href="https://blog.fixture.test/wp-content/uploads/2026/01/cropped-cup-32x32.png" sizes="32x32" />
<link rel="alternate" type="application/rss+xml" title="Slow Morning Coffee &raquo; Feed" href="https://blog.fixture.test/feed/" />
</head>
<body class="post-template-default single single-post postid-482 single-format-standard">
<a class="skip-link screen-reader-text" href="#primary">Skip to content</a>
<header id="masthead" class="site-header">
  <p class="site-title"><a href="https://blog.fixture.test/" rel="home">Slow Morning Coffee</a></p>
  <nav id="site-navigation" class="main-navigation" aria-label="Primary menu">
    <ul id="primary-menu" class="menu">
      <li><a href="https://blog.fixture.test/">Home</a></li>
      <li><a href="https://blog.fixture.test/category/brewing/">Brewing guides</a></li>
      <li><a href="https://blog.fixture.test/about/">About the blog</a></li>
    </ul>
  </nav>
</header>
<main id="primary" class="site-main">
<article id="post-482" class="post-482 post type-post status-publish format-standard has-post-thumbnail hentry category-brewing">
  <header class="entry-header">
    <h1 class="entry-title">How to Brew Pour-Over Coffee at Home</h1>
    <div class="entry-meta"><span class="posted-on">Posted on <time class="entry-date published" datetime="${PUBLISHED}">40 days ago</time></span><span class="byline"> by <span class="author vcard"><a class="url fn n" href="https://blog.fixture.test/author/maya/" rel="author">Maya Okafor</a></span></span></div>
  </header>
  <div class="entry-content">
    <p>Pour-over coffee takes about four minutes and needs only a dripper, a paper filter, a kettle and freshly ground beans. This is the method that works every time for a single cup.</p>
    <figure class="wp-block-image size-large"><img src="https://blog.fixture.test/wp-content/uploads/2026/11/pour-over-1024x683.jpg" alt="Water poured in a slow spiral over coffee grounds in a ceramic dripper" width="1024" height="683" loading="lazy" decoding="async" srcset="https://blog.fixture.test/wp-content/uploads/2026/11/pour-over-1024x683.jpg 1024w, https://blog.fixture.test/wp-content/uploads/2026/11/pour-over-300x200.jpg 300w" sizes="(max-width: 1024px) 100vw, 1024px"></figure>
    <h2 class="wp-block-heading">What do you need to make pour-over coffee?</h2>
    <ul class="wp-block-list">
      <li>A cone dripper made of ceramic, glass, plastic or steel.</li>
      <li>A paper filter that fits it, rinsed with hot water before you start.</li>
      <li>A gooseneck kettle, which makes a slow and even pour much easier.</li>
      <li>Fifteen grams of coffee and two hundred and fifty grams of water.</li>
    </ul>
    <h2 class="wp-block-heading">How much coffee should you use?</h2>
    <p>Start with a ratio of one gram of coffee to sixteen grams of water. It is a forgiving middle ground: strong enough to taste the origin of the beans, light enough that the cup stays clean. If the result tastes thin, use a little more coffee next time; if it tastes heavy or bitter, use a little less. Weigh both the coffee and the water, because a scoop of a dense light roast holds noticeably more coffee than a scoop of a dark one.</p>
    <figure class="wp-block-table"><table><thead><tr><th>Cups</th><th>Coffee</th><th>Water</th></tr></thead><tbody><tr><td>One</td><td>15 g</td><td>250 g</td></tr><tr><td>Two</td><td>30 g</td><td>500 g</td></tr></tbody></table></figure>
    <h3 class="wp-block-heading">Grind size and water temperature</h3>
    <ol class="wp-block-list">
      <li>Grind the beans to the coarseness of table salt.</li>
      <li>Heat the water to between ninety two and ninety six degrees.</li>
      <li>Pour twice the weight of the coffee and let it bloom for thirty seconds.</li>
      <li>Pour the rest in slow circles, finishing at about three minutes.</li>
    </ol>
    <p>A finer grind slows the water down and pulls more out of the coffee, which helps a light roast but over extracts a dark one. Water that is too cool leaves the cup sour and flat. The brewing research published by the <a href="https://sca.coffee/research">Specialty Coffee Association</a> explains why these ranges work, and the history of the method is covered in the <a href="https://en.wikipedia.org/wiki/Drip_coffee">article on drip coffee</a>. If your grinder makes a lot of fine dust, read our guide to <a href="https://blog.fixture.test/2026/10/choosing-a-coffee-grinder/">choosing a coffee grinder</a> before you buy new beans.</p>
    <p>Taste the cup as it cools. Sweetness and acidity show up more clearly a few minutes after brewing, so judge it then, change one thing at a time, and write down what you changed. Within a week you will have a recipe that suits your beans and your kettle, and you will know exactly how to correct a cup that drifts.</p>
    <figure class="wp-block-embed is-type-video"><iframe title="Pour-over technique in four minutes" width="560" height="315" src="https://www.youtube-nocookie.com/embed/pourover01" loading="lazy" allowfullscreen></iframe></figure>
  </div>
  <footer class="entry-footer"><span class="cat-links">Posted in <a href="https://blog.fixture.test/category/brewing/" rel="category tag">Brewing</a></span></footer>
</article>
<nav class="navigation post-navigation" aria-label="Posts"><div class="nav-previous"><a href="https://blog.fixture.test/2026/10/cold-brew-ratio/" rel="prev">Read more →</a></div></nav>
<div id="comments" class="comments-area">
  <h2 class="comments-title">2 thoughts on "How to Brew Pour-Over Coffee at Home"</h2>
  <ol class="comment-list">
    <li class="comment"><div class="comment-author vcard"><b class="fn">Sam</b> <span class="says">says:</span></div><p>Great guide, the bloom step fixed my sour cups.</p></li>
    <li class="comment"><div class="comment-author vcard"><b class="fn">Ines</b> <span class="says">says:</span></div><p>Which kettle do you use?</p></li>
  </ol>
  <div id="respond" class="comment-respond">
    <h3 id="reply-title" class="comment-reply-title">Leave a Reply</h3>
    <form action="https://blog.fixture.test/wp-comments-post.php" method="post" id="commentform" class="comment-form">
      <p class="comment-form-comment"><label for="comment">Comment</label><textarea id="comment" name="comment" rows="8"></textarea></p>
      <p class="comment-form-author"><label for="author">Name</label><input id="author" name="author" type="text"></p>
      <p class="comment-form-email"><label for="email">Email</label><input id="email" name="email" type="email"></p>
      <p class="form-submit"><input name="submit" type="submit" id="submit" class="submit" value="Post Comment"><input type="hidden" name="comment_post_ID" value="482"></p>
    </form>
  </div>
</div>
</main>
<footer id="colophon" class="site-footer"><div class="site-info"><a href="https://wordpress.org/">Proudly powered by WordPress</a></div></footer>
</body>
</html>`;

const BLOG_ROBOTS = `User-agent: *
Disallow: /wp-admin/
Allow: /wp-admin/admin-ajax.php

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: PerplexityBot
Disallow: /

User-agent: CCBot
Disallow: /

User-agent: Google-Extended
Disallow: /

Sitemap: https://blog.fixture.test/sitemap_index.xml
`;

const BLOG: Site = {
  '/2026/11/how-to-brew-pour-over-coffee/': page(BLOG_POST),
  '/robots.txt': { headers: TEXT, body: BLOG_ROBOTS },
  '/sitemap_index.xml': {
    headers: XML,
    body: '<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://blog.fixture.test/post-sitemap.xml</loc></sitemap></sitemapindex>',
  },
  '/llms.txt': {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
    body: '# Slow Morning Coffee\n\n> Brewing guides for filter coffee at home.\n\n## Guides\n\n- [Pour-over](https://blog.fixture.test/2026/11/how-to-brew-pour-over-coffee/)\n',
  },
};

/* ------------------------------------------------------------------ *
 * shop.fixture.test: a product page with JSON-LD, served uncompressed
 * ------------------------------------------------------------------ */

const PRODUCT_URL = 'https://shop.fixture.test/products/ceramic-pour-over-dripper';

const PRODUCT_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ceramic Pour-Over Dripper, Size 02 | Fixture Coffee Supply</title>
  <meta name="description" content="A size 02 ceramic cone dripper that holds heat for an even extraction. Fits standard filters and most mugs. Free shipping over 40 dollars.">
  <meta name="keywords" content="pour over, dripper, ceramic dripper, coffee">
  <link rel="canonical" href="${PRODUCT_URL}">
  <meta property="og:site_name" content="Fixture Coffee Supply">
  <meta property="og:url" content="${PRODUCT_URL}">
  <meta property="og:title" content="Ceramic Pour-Over Dripper, Size 02">
  <meta property="og:type" content="product">
  <meta property="og:description" content="A ceramic cone dripper that holds heat for an even extraction.">
  <meta property="og:image" content="https://shop.fixture.test/cdn/products/dripper-main.jpg">
  <meta property="product:price:amount" content="34.00">
  <meta property="product:price:currency" content="USD">
  <meta name="twitter:card" content="summary_large_image">
  <link href="https://shop.fixture.test/cdn/theme/base.css" rel="stylesheet" type="text/css" media="all">
  <link href="https://shop.fixture.test/cdn/theme/component-product.css" rel="stylesheet" type="text/css" media="all">
  <link href="https://shop.fixture.test/cdn/theme/component-price.css" rel="stylesheet" type="text/css" media="all">
  <link href="https://shop.fixture.test/cdn/theme/component-rating.css" rel="stylesheet" type="text/css" media="all">
  <link href="https://shop.fixture.test/cdn/theme/section-faq.css" rel="stylesheet" type="text/css" media="all">
  <script type="application/ld+json">{"@context":"https://schema.org/","@graph":[{"@type":"Product","name":"Ceramic Pour-Over Dripper, Size 02","image":["https://shop.fixture.test/cdn/products/dripper-main.jpg"],"description":"A size 02 ceramic cone dripper.","sku":"DRIP-02-WHT","brand":{"@type":"Brand","name":"Fixture"},"offers":{"@type":"Offer","url":"${PRODUCT_URL}","priceCurrency":"USD","price":"34.00","availability":"https://schema.org/InStock"},"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.8","reviewCount":"212"},"review":[{"@type":"Review","author":{"@type":"Person","name":"Dana R."},"reviewRating":{"@type":"Rating","ratingValue":"5"}}]},{"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Brewers","item":"https://shop.fixture.test/collections/brewers"},{"@type":"ListItem","position":2,"name":"Ceramic Pour-Over Dripper"}]}]}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Fixture Coffee Supply","url":"https://shop.fixture.test/","logo":"https://shop.fixture.test/cdn/logo.png"}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is the dripper dishwasher safe?","acceptedAnswer":{"@type":"Answer","text":"Yes, on the top rack."}},{"@type":"Question","name":"Which filters fit?","acceptedAnswer":{"@type":"Answer","text":"Any size 02 cone filter."}}]}</script>
</head>
<body class="template-product">
  <a class="skip-to-content-link" href="#MainContent">Skip to content</a>
  <header class="header">
    <a href="https://shop.fixture.test/" class="header__heading-link">Fixture Coffee Supply</a>
    <nav class="header__inline-menu"><ul class="list-menu"><li><a href="https://shop.fixture.test/collections/brewers">Brewers</a></li><li><a href="https://shop.fixture.test/collections/coffee">Coffee</a></li><li><a href="https://shop.fixture.test/pages/about">Our story</a></li></ul></nav>
    <a href="https://shop.fixture.test/cart" class="header__icon header__icon--cart"><svg class="icon icon-cart" viewBox="0 0 40 40"><path d="M15 31a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></svg></a>
  </header>
  <main id="MainContent" class="content-for-layout" role="main">
    <section class="product">
      <div class="product__media">
        <img src="https://shop.fixture.test/cdn/products/dripper-main.jpg" alt="White ceramic cone dripper on a glass server" width="1200" height="1200">
        <img src="https://shop.fixture.test/cdn/products/dripper-side.jpg" alt="The dripper seen from the side, showing the spiral ribs" width="600" height="600">
        <img src="https://shop.fixture.test/cdn/products/dripper-top.jpg" style="max-width:100%;height:auto">
        <img src="http://cdn.shop.fixture.test/badges/secure-checkout.png" alt="Secure checkout" width="120" height="40">
      </div>
      <div class="product__info-container">
        <h1 class="product__title">Ceramic Pour-Over Dripper, Size 02</h1>
        <p class="price">$34.00</p>
        <p class="product__description">A size 02 ceramic cone dripper that holds its heat, so the water stays hot from the first pour to the last and the coffee extracts evenly.</p>
        <form method="post" action="/cart/add" class="product-form">
          <label for="Option-size">Colour</label>
          <select id="Option-size" name="options[Colour]"><option>White</option><option>Black</option></select>
          <input type="number" name="quantity" value="1" min="1" class="quantity__input">
          <button type="submit" name="add" class="product-form__submit button">Add to cart</button>
        </form>
        <h2>Features</h2>
        <ul class="product-features">
          <li>Thick porcelain walls that hold heat through the whole brew.</li>
          <li>Spiral ribs that keep the filter off the wall so air can escape.</li>
          <li>A single large hole that lets you control the flow with your pour.</li>
          <li>Fits size 02 cone filters and sits steady on most mugs and servers.</li>
        </ul>
        <p>Ceramic is the traditional material for cone drippers because it holds heat far better than plastic. Warm the dripper with hot water before you brew, discard the water, and the walls will keep the slurry at a steady temperature for the full three or four minutes of a pour. That stability is what makes the cup taste clean and sweet rather than sour at the edges. The glaze is smooth and easy to rinse, and the base is wide enough to sit on most mugs and glass servers without wobbling.</p>
        <h2>Specifications</h2>
        <table class="product-specs"><tbody><tr><th scope="row">Material</th><td>Glazed porcelain</td></tr><tr><th scope="row">Filter size</th><td>02 cone</td></tr><tr><th scope="row">Capacity</th><td>One to four cups</td></tr><tr><th scope="row">Weight</th><td>420 g</td></tr></tbody></table>
        <p>Every dripper is fired twice and checked by hand before it ships. If yours arrives chipped or cracked we will replace it free of charge, and if it is simply not for you, send it back unused within thirty days for a full refund. Orders over forty dollars ship free within the country, and most orders leave our roastery the next working day. Read more about <a href="https://shop.fixture.test/pages/shipping">shipping and returns</a> or browse our <a href="https://shop.fixture.test/collections/filters">paper filters</a> and <a href="https://shop.fixture.test/collections/kettles">gooseneck kettles</a>.</p>
        <h2>Frequently asked questions</h2>
        <h3>Is the dripper dishwasher safe?</h3>
        <p>Yes. The glaze is fired at a high temperature, so the top rack of a dishwasher will not dull it. Hand washing keeps the base looking new for longer.</p>
        <h3>Which filters fit?</h3>
        <p>Any size 02 cone filter fits, paper or cloth. Rinse paper filters with hot water first so the coffee does not taste of paper.</p>
      </div>
    </section>
    <section class="product-reviews" id="reviews">
      <h2>Customer reviews</h2>
      <div class="review"><h4>Holds heat beautifully</h4><p>I preheat it with the kettle and my cups are noticeably sweeter. Five stars.</p></div>
      <div class="review"><h4>Lovely weight</h4><p>Feels solid on the mug and the flow is easy to control.</p></div>
    </section>
  </main>
  <footer class="footer"><ul class="footer-links"><li><a href="https://shop.fixture.test/policies/privacy-policy">Privacy policy</a></li><li><a href="https://instagram.com/fixturecoffee">Instagram</a></li></ul></footer>
</body>
</html>`;

const SHOP: Site = {
  '/products/ceramic-pour-over-dripper': {
    headers: { ...HTML, 'x-content-type-options': 'nosniff', server: 'cloudflare' },
    body: PRODUCT_PAGE,
  },
  '/robots.txt': {
    headers: TEXT,
    body: 'User-agent: *\nDisallow: /cart\nDisallow: /checkout\nDisallow: /account\n\nUser-agent: GPTBot\nDisallow: /\n',
  },
  '/sitemap.xml': urlset(PRODUCT_URL, 'https://shop.fixture.test/collections/brewers'),
  '/favicon.ico': ICON,
};

/* ------------------------------------------------------------------ *
 * app.fixture.test: a client rendered shell, over plain HTTP
 * ------------------------------------------------------------------ */

const SPA_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acme Dashboard</title><link rel="stylesheet" href="/static/css/main.3f2a91.css"><script defer="defer" src="/static/js/main.8c1d42.js"></script></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>`;

const APP: Site = {
  '/': { headers: { 'content-type': 'text/html', 'x-powered-by': 'Express' }, body: SPA_SHELL },
};

/* ------------------------------------------------------------------ *
 * cjk.fixture.test: a Chinese article with hreflang alternates
 * ------------------------------------------------------------------ */

const CJK_URL = 'https://cjk.fixture.test/zh/pour-over-guide';
const CJK_BODY_PARAGRAPH =
  '冲煮时先用热水润湿滤纸，倒掉温杯的水，再倒入研磨好的咖啡粉并轻轻摇平。第一次注水约为粉量的两倍，让咖啡粉闷蒸三十秒，二氧化碳排出之后再继续注水。之后以画圆的方式缓慢注入其余的水，水流保持细而稳定，避免直接冲到滤纸边缘。整个过程大约三分钟结束，滴滤完成后先等一两分钟再品尝，甜感与酸质会更加清楚。';

const CJK_PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>手冲咖啡入门指南在家冲出一杯好咖啡的完整步骤和技巧</title>
<meta name="description" content="本文介绍在家冲手冲咖啡所需的器具、粉水比例、研磨粗细与注水手法，并给出一份可以照着做的四分钟冲煮流程，帮助新手稳定地冲出一杯干净、甜感明显的咖啡。">
<link rel="canonical" href="${CJK_URL}">
<link rel="alternate" hreflang="zh-CN" href="${CJK_URL}">
<link rel="alternate" hreflang="en" href="https://cjk.fixture.test/en/pour-over-guide">
<link rel="alternate" hreflang="x-default" href="https://cjk.fixture.test/en/pour-over-guide">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta property="og:type" content="article">
<meta property="og:title" content="手冲咖啡入门指南">
<meta property="og:description" content="器具、粉水比例、研磨与注水，一份四分钟的冲煮流程。">
<meta property="og:url" content="${CJK_URL}">
<meta property="og:image" content="https://cjk.fixture.test/images/pour-over.jpg">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="手冲咖啡入门指南">
<meta name="twitter:description" content="器具、粉水比例、研磨与注水。">
<meta name="twitter:image" content="https://cjk.fixture.test/images/pour-over.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"手冲咖啡入门指南","author":{"@type":"Person","name":"林晓"},"publisher":{"@type":"Organization","name":"慢咖啡"},"datePublished":"${PUBLISHED}","dateModified":"${MODIFIED}"}</script>
<style>body{font-family:sans-serif;margin:0}main{max-width:40rem;margin:auto}</style>
</head>
<body>
<header><a href="https://cjk.fixture.test/zh/">慢咖啡首页</a></header>
<main>
<article>
<h1>手冲咖啡入门指南</h1>
<p>手冲咖啡大约需要四分钟，只需要滤杯、滤纸、手冲壶和新鲜研磨的咖啡豆。下面是一杯的标准做法。</p>
<img src="https://cjk.fixture.test/images/pour-over.jpg" alt="细水流以画圈的方式注入陶瓷滤杯中的咖啡粉" width="1200" height="800">
<h2>手冲咖啡需要哪些器具？</h2>
<ol><li>一个锥形滤杯和合适的滤纸。</li><li>一把细口手冲壶。</li><li>一台磨豆机和一台电子秤。</li></ol>
<h2>粉水比例应该是多少？</h2>
<p>${CJK_BODY_PARAGRAPH}</p>
<table><thead><tr><th>杯数</th><th>咖啡粉</th><th>水量</th></tr></thead><tbody><tr><td>一杯</td><td>15克</td><td>250克</td></tr></tbody></table>
<p>${CJK_BODY_PARAGRAPH}</p>
<p>${CJK_BODY_PARAGRAPH}</p>
<p>更多冲煮理论可以参考<a href="https://sca.coffee/research">精品咖啡协会的研究</a>以及<a href="https://zh.wikipedia.org/wiki/滴滤咖啡">维基百科的滴滤咖啡条目</a>，也可以阅读我们的<a href="https://cjk.fixture.test/zh/grinder-guide">磨豆机选购指南</a>和<a href="https://cjk.fixture.test/zh/bean-guide">咖啡豆入门</a>。</p>
</article>
</main>
<footer><a href="https://cjk.fixture.test/zh/about">关于我们</a></footer>
</body>
</html>`;

const CJK: Site = {
  '/zh/pour-over-guide': page(CJK_PAGE),
  '/robots.txt': {
    headers: TEXT,
    body: 'User-agent: *\nAllow: /\n\nSitemap: https://cjk.fixture.test/sitemap.xml\n',
  },
  '/sitemap.xml': urlset(CJK_URL, 'https://cjk.fixture.test/en/pour-over-guide'),
};

/* ------------------------------------------------------------------ *
 * A plain, well built article used by several hosts
 * ------------------------------------------------------------------ */

export function standardArticle(url: string, options: { icon?: boolean } = {}): string {
  const host = new URL(url).origin;
  const filler =
    'Each paragraph here carries real sentences so the page has enough substance to be measured fairly. '.repeat(
      6
    );
  const icon = options.icon === false ? '' : '<link rel="icon" href="/favicon.png">';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Choosing a Coffee Grinder: Burr Sizes Explained</title>
<meta name="description" content="Flat or conical burrs, steel or ceramic, and how much grind consistency matters for filter coffee, explained with a buying checklist you can use.">
<link rel="canonical" href="${url}">
${icon}
<meta property="og:type" content="article">
<meta property="og:title" content="Choosing a Coffee Grinder">
<meta property="og:description" content="Burr types, consistency and a buying checklist.">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${host}/images/grinder.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Choosing a Coffee Grinder">
<meta name="twitter:description" content="Burr types, consistency and a buying checklist.">
<meta name="twitter:image" content="${host}/images/grinder.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Article","headline":"Choosing a Coffee Grinder","author":{"@type":"Person","name":"Rui Tanaka"},"publisher":{"@type":"Organization","name":"Grind Notes"},"datePublished":"${PUBLISHED}","dateModified":"${MODIFIED}"},{"@type":"Organization","name":"Grind Notes","url":"${host}/"},{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Do I need a burr grinder?","acceptedAnswer":{"@type":"Answer","text":"For filter coffee, yes."}}]}]}</script>
</head>
<body>
<header><nav><a href="${host}/">Home</a></nav></header>
<main>
<article>
<h1>Choosing a Coffee Grinder</h1>
<p>A burr grinder makes the biggest difference to filter coffee because it grinds evenly, and even grounds extract evenly.</p>
<img src="${host}/images/grinder.jpg" alt="A hand grinder next to a bag of beans" width="800" height="600">
<h2>Do you need a burr grinder?</h2>
<p>${filler}</p>
<ul><li>Flat burrs grind very evenly.</li><li>Conical burrs are quieter and cheaper.</li><li>Steel burrs are sharper than ceramic ones.</li></ul>
<h2>How much should you spend?</h2>
<p>${filler}</p>
<table><thead><tr><th>Budget</th><th>What you get</th></tr></thead><tbody><tr><td>Low</td><td>A hand grinder</td></tr><tr><td>High</td><td>A flat burr electric grinder</td></tr></tbody></table>
<p>${filler} See the <a href="https://sca.coffee/research">Specialty Coffee Association research</a>, the <a href="https://en.wikipedia.org/wiki/Burr_mill">burr mill article</a>, our <a href="${host}/brewing/">brewing guides</a>, the <a href="${host}/beans/">bean buying guide</a> and our <a href="${host}/kettles/">kettle reviews</a>.</p>
</article>
</main>
<footer><p>Grind Notes</p></footer>
</body>
</html>`;
}

/** Site files for a host that publishes everything a crawler looks for. */
function completeSiteFiles(origin: string): Site {
  return {
    '/robots.txt': {
      headers: TEXT,
      body: `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
    },
    '/sitemap.xml': urlset(`${origin}/`),
    '/llms.txt': { headers: TEXT, body: '# Grind Notes\n\n> Grinder reviews.\n' },
  };
}

const NOINDEX: Site = {
  '/staging-preview': page(standardArticle('https://noindex.fixture.test/staging-preview'), {
    'x-robots-tag': 'noindex, nofollow',
  }),
  ...completeSiteFiles('https://noindex.fixture.test'),
};

/** Three redirect hops, each one slow, in front of a fast final page. */
const REDIRECT: Site = {
  '/start': (secure) =>
    secure
      ? { status: 302, headers: { location: '/landing' }, delayMs: 600 }
      : { status: 301, headers: { location: 'https://redirect.fixture.test/start' }, delayMs: 600 },
  '/landing': { status: 301, headers: { location: '/landing/' }, delayMs: 600 },
  '/landing/': page(standardArticle('https://redirect.fixture.test/landing/')),
  ...completeSiteFiles('https://redirect.fixture.test'),
};

/* ------------------------------------------------------------------ *
 * Encodings other than UTF-8
 * ------------------------------------------------------------------ */

/** Just enough windows-1251 to write Russian prose: ASCII plus the Cyrillic alphabet. */
function encodeWindows1251(text: string): Buffer {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code < 0x80) bytes.push(code);
    else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xc0);
    else if (code === 0x0401) bytes.push(0xa8);
    else if (code === 0x0451) bytes.push(0xb8);
    else throw new Error(`No windows-1251 byte for ${char}`);
  }
  return Buffer.from(bytes);
}

export const RUSSIAN_TITLE = 'Как заваривать кофе в воронке: пошаговое руководство';
const RUSSIAN_SENTENCE =
  'Воронка позволяет приготовить чистую и сладкую чашку кофе всего за четыре минуты, если соблюдать пропорцию и следить за температурой воды. ';

const RUSSIAN_PAGE = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=windows-1251">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${RUSSIAN_TITLE}</title>
<meta name="description" content="Пропорции, помол, температура воды и техника пролива для приготовления кофе в воронке дома. Простой рецепт на одну чашку для начинающих.">
<link rel="canonical" href="http://legacy.fixture.test/ru/voronka">
</head>
<body>
<h1>Как заваривать кофе в воронке</h1>
<p>${RUSSIAN_SENTENCE.repeat(18)}</p>
<p><a href="/ru/">Главная</a> <a href="/ru/pomol">Помол</a> <a href="/ru/zerna">Зерна</a></p>
</body>
</html>`;

const LEGACY: Site = {
  '/ru/voronka': {
    headers: { 'content-type': 'text/html' },
    body: encodeWindows1251(RUSSIAN_PAGE),
  },
  '/ja/hand-drip': {
    headers: { 'content-type': 'text/html; charset=Shift_JIS' },
    body: Buffer.from(
      'PCFET0NUWVBFIGh0bWw+PGh0bWwgbGFuZz0iamEiPjxoZWFkPjxtZXRhIGNoYXJzZXQ9IlNoaWZ0X0pJUyI+PHRpdGxlPoNSgVuDcYFbgsyfuYLqlfuBRoNug5ODaINog4qDYoN2gsyK7pZ7gsaO6I+HgvCSmpRKgsmJ8JDgPC90aXRsZT48L2hlYWQ+PGJvZHk+PGgxPoNug5ODaINog4qDYoN2gsyK7pZ7PC9oMT48cD6DboOTg2iDaIOKg2KDdoLNgUGDaIOKg2KDcIFbgsaDeYFbg3CBW4N0g0KDi4NegVuBQYNQg2eDi4FBlNKCq4K9gsSCzJOkgqqCoILqgs6OboLfgueC6oLcgreBQjwvcD48L2JvZHk+PC9odG1sPg==',
      'base64'
    ),
  },
};

/* ------------------------------------------------------------------ *
 * Site file variants
 * ------------------------------------------------------------------ */

/** robots.txt labelled text/html by a CDN, and an HTML catch-all for llms.txt. */
const CDN: Site = {
  '/': page(standardArticle('https://cdn.fixture.test/')),
  '/robots.txt': {
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: 'User-agent: *\nAllow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n',
  },
  '/llms.txt': page(
    '<!doctype html><html><head><title>Home</title></head><body><h1>Home</h1></body></html>'
  ),
};

/** Every site file answers with a failure that says nothing about whether it exists. */
const FLAKY: Site = {
  '/': page(standardArticle('https://flaky.fixture.test/', { icon: false })),
  '/robots.txt': { status: 503, headers: TEXT, body: 'Service Unavailable' },
  '/llms.txt': {
    status: 429,
    headers: { ...TEXT, 'retry-after': '120' },
    body: 'Too Many Requests',
  },
  '/sitemap.xml': { status: 500, headers: TEXT, body: 'Internal Server Error' },
  '/favicon.ico': { status: 502, headers: TEXT, body: 'Bad Gateway' },
};

/** robots.txt names a sitemap that is gone, but the conventional one exists. */
const STALE: Site = {
  '/': page(standardArticle('https://stale.fixture.test/')),
  '/robots.txt': {
    headers: TEXT,
    body: 'User-agent: *\nAllow: /\nSitemap: https://stale.fixture.test/sitemap-2019.xml\n',
  },
  '/sitemap.xml': urlset('https://stale.fixture.test/'),
};

/** robots.txt names a sitemap that is gone, and there is no other. */
const DEADMAP: Site = {
  '/': page(standardArticle('https://deadmap.fixture.test/')),
  '/robots.txt': {
    headers: TEXT,
    body: 'User-agent: *\nAllow: /\nSitemap: https://deadmap.fixture.test/missing.xml\n',
  },
};

/** A robots.txt so slow the probe gives up. */
const SLOWBOTS: Site = {
  '/': page(standardArticle('https://slowbots.fixture.test/')),
  '/robots.txt': { headers: TEXT, body: 'User-agent: *\nDisallow: /\n', delayMs: 7000 },
};

/* ------------------------------------------------------------------ *
 * Failures
 * ------------------------------------------------------------------ */

const FAILURES: Record<string, Site> = {
  'huge.fixture.test': {
    '/': {
      headers: HTML,
      body: `<!doctype html><html><body><p>${'x'.repeat(2_600_000)}</p></body></html>`,
    },
  },
  'files.fixture.test': {
    '/report.pdf': { headers: { 'content-type': 'application/pdf' }, body: '%PDF-1.7' },
  },
  'gone.fixture.test': {},
  'evil.fixture.test': {
    '/': { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } },
  },
  'loop.fixture.test': { '/': { status: 302, headers: { location: '/' } } },
  'hang.fixture.test': { '/': { hang: true } },
};

const SITES: Record<string, Site> = {
  'blog.fixture.test': BLOG,
  'shop.fixture.test': SHOP,
  'app.fixture.test': APP,
  'cjk.fixture.test': CJK,
  'noindex.fixture.test': NOINDEX,
  'redirect.fixture.test': REDIRECT,
  'legacy.fixture.test': LEGACY,
  'cdn.fixture.test': CDN,
  'flaky.fixture.test': FLAKY,
  'stale.fixture.test': STALE,
  'deadmap.fixture.test': DEADMAP,
  'slowbots.fixture.test': SLOWBOTS,
  ...FAILURES,
};

/** Every request the fixture web answered, for tests that count upstream fetches. */
export const requestLog: string[] = [];

function handler(secure: boolean) {
  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
    const path = (req.url ?? '/').split('?')[0];
    requestLog.push(`${secure ? 'https' : 'http'}://${host}${req.url ?? '/'}`);

    const entry = SITES[host]?.[path];
    const reply: Reply =
      typeof entry === 'function'
        ? entry(secure)
        : (entry ?? { status: 404, headers: TEXT, body: 'Not Found' });
    if (reply.hang) return;

    const send = () => {
      let body =
        typeof reply.body === 'string'
          ? Buffer.from(reply.body, 'utf8')
          : (reply.body ?? Buffer.alloc(0));
      const headers: Record<string, string> = { ...reply.headers };
      if (reply.gzip) {
        body = gzipSync(body);
        headers['content-encoding'] = 'gzip';
        headers.vary = 'Accept-Encoding';
      }
      headers['content-length'] = String(body.length);
      res.writeHead(reply.status ?? 200, headers);
      res.end(body);
    };
    if (reply.delayMs) setTimeout(send, reply.delayMs);
    else send();
  };
}

export interface FixtureServers {
  /** True when HTTPS is served too, which needs E2E_TLS_DIR from the runner. */
  tls: boolean;
  close(): Promise<void>;
}

function listen(server: http.Server | https.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, FIXTURE_ADDRESS, () => resolve());
  });
}

/** Start the fixture web on port 80, and on 443 when the runner made certificates. */
export async function startFixtureServers(): Promise<FixtureServers> {
  const servers: (http.Server | https.Server)[] = [http.createServer(handler(false))];
  const tlsDir = process.env.E2E_TLS_DIR;
  if (tlsDir) {
    servers.push(
      https.createServer(
        {
          key: readFileSync(join(tlsDir, 'site.key')),
          cert: readFileSync(join(tlsDir, 'site.pem')),
        },
        handler(true)
      )
    );
  }
  await listen(servers[0], 80);
  if (servers[1]) await listen(servers[1], 443);
  return {
    tls: servers.length === 2,
    close: async () => {
      for (const server of servers) {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  };
}

/** Whether this process can serve the fixture web: true only inside the runner's namespace. */
export async function canServeFixtures(): Promise<boolean> {
  const probe = http.createServer();
  try {
    await listen(probe, 80);
    const address = probe.address() as AddressInfo;
    return address.address === FIXTURE_ADDRESS;
  } catch {
    return false;
  } finally {
    probe.close();
  }
}

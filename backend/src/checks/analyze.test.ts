import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePage } from '../services/seoScanner.js';
import { CHECK_DEFS } from './catalog.js';
import type { SeoReport, CheckStatus } from '../types/seo.js';
import type { SiteResources } from './context.js';

const words = Array.from({ length: 340 }, (_, i) => `word${i}`).join(' ');

/** An ISO date this many days before today, so freshness verdicts do not expire. */
function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

const RICH_SITE: SiteResources = {
  robotsTxt: {
    found: true,
    text: 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml',
  },
  sitemap: { found: true, url: 'https://example.com/sitemap.xml', source: 'robots' },
  faviconFallback: true,
  llmsTxt: { found: true },
};

const GOOD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>A perfectly sized page title for SEO testing here</title>
  <meta name="description" content="This meta description is long enough to satisfy the recommended one hundred and twenty to one hundred sixty character range used for search snippets.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="https://example.com/page">
  <link rel="icon" href="/favicon.svg">
  <meta property="og:title" content="OG Title">
  <meta property="og:description" content="OG Description">
  <meta property="og:image" content="https://example.com/img.png">
  <meta property="og:url" content="https://example.com/page">
  <meta property="og:type" content="article">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Twitter Title">
  <meta name="twitter:description" content="Twitter Description">
  <meta name="twitter:image" content="https://example.com/img.png">
  <script type="application/ld+json">
  {"@context":"https://schema.org","@type":"Article","author":{"@type":"Person","name":"A Writer"},
   "datePublished":"${isoDaysAgo(120)}","dateModified":"${isoDaysAgo(30)}"}
  </script>
</head>
<body>
  <header><nav><a href="/home">Home</a></nav></header>
  <main>
    <article>
      <h1>How do you audit a page for SEO?</h1>
      <p>Run the page through a scanner that checks meta tags, structure, and schema, then fix the failures in order of weight.</p>
      <h2>What does the scanner look at?</h2>
      <ul><li>Meta tags</li><li>Structured data</li></ul>
      <table><tr><th>Check</th></tr><tr><td>Title</td></tr></table>
      <p>${words}</p>
      <a href="/guide">Read the full guide</a>
      <a href="/pricing">See pricing details</a>
      <a href="/about">About the team</a>
      <a href="https://developers.google.com/search">Google documentation</a>
      <a href="https://schema.org/Article">Schema reference</a>
      <img src="a.png" alt="A described image" width="600" height="400">
    </article>
  </main>
  <footer><p>Footer</p></footer>
</body>
</html>`;

function build(
  html: string,
  overrides: Partial<Parameters<typeof analyzePage>[0]> = {}
): SeoReport {
  return analyzePage({
    html,
    finalUrl: 'https://example.com/page',
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-encoding': 'gzip',
      'strict-transport-security': 'max-age=63072000',
      'x-content-type-options': 'nosniff',
    },
    statusCode: 200,
    redirectChain: ['https://example.com/page'],
    loadTimeMs: 300,
    site: RICH_SITE,
    ...overrides,
  });
}

function statusOf(report: SeoReport, id: string): CheckStatus {
  const check = report.checks.find((c) => c.id === id);
  assert.ok(check, `expected a check with id "${id}"`);
  return check.status;
}

describe('report structure', () => {
  test('every emitted check id exists in the catalog', () => {
    const report = build(GOOD_HTML);
    for (const check of report.checks) {
      assert.ok(CHECK_DEFS[check.id], `check "${check.id}" is missing a catalog definition`);
    }
  });

  test('no check id is emitted twice', () => {
    const ids = build(GOOD_HTML).checks.map((c) => c.id);
    assert.equal(
      new Set(ids).size,
      ids.length,
      'duplicate check ids would be counted twice in the score'
    );
  });

  test('every catalog check is emitted exactly once', () => {
    // Deleting a whole check module used to leave the suite green.
    const ids = build(GOOD_HTML)
      .checks.map((c) => c.id)
      .sort();
    assert.deepEqual(ids, Object.keys(CHECK_DEFS).sort());
  });

  test('a well built page scores 99 and rates Good', () => {
    // Pinned exactly: the old ">= 85" floor absorbed three weight-5 checks
    // regressing to fail without the suite noticing.
    const report = build(GOOD_HTML);
    assert.equal(report.score, 99);
    assert.equal(report.rating.band, 'good');
    assert.deepEqual(report.summary, { passed: 55, warnings: 1, failed: 0, info: 3, total: 59 });
    const notPassing = report.checks
      .filter((c) => c.status !== 'pass')
      .map((c) => `${c.id}:${c.status}`);
    assert.deepEqual(notPassing.sort(), [
      'answer-schema:warning',
      'form-labels:info',
      'hreflang:info',
      'iframe-title:info',
    ]);
  });

  test('an empty page rates Start Here', () => {
    const report = build('<html><head></head><body></body></html>', { site: undefined });
    assert.ok(report.score < 50, `expected under 50, got ${report.score}`);
    assert.equal(report.rating.band, 'start-here');
  });

  test('summary counts match an independent count of the check list', () => {
    // Counted here from the checks themselves rather than checking that the
    // buckets add up, which held however wrong the bucketing was.
    for (const html of [GOOD_HTML, '<html><head></head><body><p>short</p></body></html>']) {
      const report = build(html);
      const count = (status: CheckStatus) =>
        report.checks.filter((c) => c.status === status).length;
      assert.deepEqual(report.summary, {
        passed: count('pass'),
        warnings: count('warning'),
        failed: count('fail'),
        info: count('info'),
        total: report.checks.length,
      });
    }
  });

  test('recommendations are ordered by recoverable score points', () => {
    const report = build('<html><head></head><body><p>short</p></body></html>');
    const points = report.recommendations.map((r) => {
      const check = report.checks.find((c) => c.id === r.id)!;
      return check.weight * (check.status === 'fail' ? 1 : 0.5);
    });
    for (let i = 1; i < points.length; i++) {
      assert.ok(
        points[i - 1] >= points[i],
        `recommendation ${i} recovers more than the one before it`
      );
    }
  });

  test('every recommendation carries usable remediation text', () => {
    for (const rec of build('<html><head></head><body></body></html>').recommendations) {
      assert.ok(rec.fix.length > 20, `${rec.id} has no usable fix text`);
      assert.ok(['high', 'medium', 'low'].includes(rec.impact));
    }
  });
});

describe('meta checks', () => {
  test('canonical is read from href and matched against the page URL', () => {
    const report = build(GOOD_HTML);
    assert.equal(statusOf(report, 'canonical'), 'pass');
    assert.equal(statusOf(report, 'canonical-self'), 'pass');
  });

  test('a canonical pointing elsewhere is flagged', () => {
    const html =
      '<html><head><link rel="canonical" href="https://other.com/x"></head><body></body></html>';
    assert.equal(statusOf(build(html), 'canonical-self'), 'warning');
  });

  test('duplicate canonicals fail', () => {
    const html = `<html><head>
      <link rel="canonical" href="https://example.com/a">
      <link rel="canonical" href="https://example.com/b">
    </head><body></body></html>`;
    assert.equal(statusOf(build(html), 'canonical'), 'fail');
  });

  test('missing robots meta passes because the default is index, follow', () => {
    assert.equal(statusOf(build('<html><head></head><body></body></html>'), 'robots-meta'), 'pass');
  });

  test('noindex fails', () => {
    const html = '<html><head><meta name="robots" content="noindex"></head><body></body></html>';
    assert.equal(statusOf(build(html), 'robots-meta'), 'fail');
  });

  test('a viewport that blocks zoom is a warning', () => {
    const html =
      '<html><head><meta name="viewport" content="width=device-width, user-scalable=no"></head><body></body></html>';
    assert.equal(statusOf(build(html), 'viewport'), 'warning');
  });

  test('legacy http-equiv charset is detected', () => {
    const html =
      '<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head><body></body></html>';
    assert.equal(statusOf(build(html), 'charset'), 'pass');
  });

  test('meta keywords is flagged as obsolete', () => {
    const html =
      '<html><head><meta name="keywords" content="seo, tools"></head><body></body></html>';
    assert.equal(statusOf(build(html), 'meta-keywords'), 'warning');
  });

  test('duplicate title tags fail', () => {
    const html = '<html><head><title>One</title><title>Two</title></head><body></body></html>';
    assert.equal(statusOf(build(html), 'title-single'), 'fail');
  });
});

describe('crawlability and headers', () => {
  test('X-Robots-Tag noindex fails even when the HTML is clean', () => {
    const report = build(GOOD_HTML, { headers: { 'x-robots-tag': 'noindex, nofollow' } });
    assert.equal(statusOf(report, 'x-robots-tag'), 'fail');
  });

  test('a robots.txt that is genuinely absent is a warning, not a failure', () => {
    const absent = {
      ...RICH_SITE,
      robotsTxt: { found: false, text: '', outcome: 'absent' as const },
    };
    assert.equal(statusOf(build(GOOD_HTML, { site: absent }), 'robots-txt'), 'warning');
  });

  test('a robots.txt that could not be read is reported as unevaluated, never as absent', () => {
    // site omitted means nothing was probed. Saying 'no robots.txt' there would
    // also hand the AI crawler check a false pass.
    const report = build(GOOD_HTML, { site: undefined });
    assert.equal(statusOf(report, 'robots-txt'), 'info');
    assert.equal(statusOf(report, 'ai-crawler-access'), 'info');
  });

  test('sitemap declared in robots.txt passes', () => {
    assert.equal(statusOf(build(GOOD_HTML), 'sitemap'), 'pass');
  });

  test('hreflang without x-default is a warning', () => {
    const html = `<html><head>
      <link rel="alternate" hreflang="en" href="https://example.com/en">
      <link rel="alternate" hreflang="fr" href="https://example.com/fr">
    </head><body></body></html>`;
    assert.equal(statusOf(build(html), 'hreflang'), 'warning');
  });

  test('no hreflang is informational rather than penalised', () => {
    assert.equal(statusOf(build(GOOD_HTML), 'hreflang'), 'info');
  });
});

describe('technical checks', () => {
  test('mixed content fails on an HTTPS page', () => {
    const html = '<html><body><img src="http://insecure.example/a.png"></body></html>';
    assert.equal(statusOf(build(html), 'mixed-content'), 'fail');
  });

  test('mixed content is not applicable on an HTTP page', () => {
    const report = build('<html><body></body></html>', { finalUrl: 'http://example.com/page' });
    assert.equal(statusOf(report, 'mixed-content'), 'info');
    assert.equal(statusOf(report, 'https'), 'fail');
  });

  test('long redirect chains fail', () => {
    const report = build(GOOD_HTML, {
      redirectChain: [
        'http://a.com/',
        'https://a.com/',
        'https://www.a.com/',
        'https://www.a.com/x',
        'https://www.a.com/y',
      ],
    });
    assert.equal(statusOf(report, 'redirects'), 'fail');
  });

  test('missing compression header is a warning', () => {
    const report = build(GOOD_HTML, { headers: { 'content-type': 'text/html' } });
    assert.equal(statusOf(report, 'compression'), 'warning');
  });

  test('invalid JSON-LD is reported', () => {
    const html =
      '<html><head><script type="application/ld+json">{nope}</script></head><body></body></html>';
    const report = build(html);
    assert.equal(statusOf(report, 'structured-data'), 'warning');
    assert.match(report.checks.find((c) => c.id === 'structured-data')!.message, /invalid JSON/);
  });

  test('schema types are extracted, including from @graph', () => {
    const html = `<html><head><script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"WebSite"}]}
    </script></head><body></body></html>`;
    const report = build(html);
    assert.deepEqual(report.details.schemaTypes.sort(), ['Organization', 'WebSite']);
    assert.equal(statusOf(report, 'schema-core-types'), 'pass');
  });
});

describe('content checks', () => {
  test('word count ignores script and style content', () => {
    const html = `<html><body><p>only four visible words</p><script>${words}</script></body></html>`;
    const report = build(html);
    assert.equal(report.details.wordCount, 4);
    assert.equal(statusOf(report, 'word-count'), 'fail');
  });

  test('subdomains count as internal links', () => {
    const html = `<html><body>
      <a href="https://blog.example.com/post">Read the blog post</a>
      <a href="/local">A local page here</a>
      <a href="https://elsewhere.test/x">External reference</a>
    </body></html>`;
    const report = build(html, { finalUrl: 'https://www.example.com/page' });
    assert.equal(report.details.links.internal, 2);
    assert.equal(report.details.links.external, 1);
  });

  test('generic anchor text is flagged', () => {
    const html = `<html><body>
      <a href="/a">click here</a><a href="/b">read more</a>
      <a href="/c"></a><a href="/d">more</a><a href="/e">here</a>
    </body></html>`;
    assert.equal(statusOf(build(html), 'anchor-quality'), 'fail');
  });
});

describe('accessibility checks', () => {
  test('images without alt are counted', () => {
    const html =
      '<html><body><img src="a.png"><img src="b.png" alt="ok"><img src="c.png"><img src="d.png"></body></html>';
    const report = build(html);
    assert.equal(report.details.images.withoutAlt, 3);
    assert.equal(statusOf(report, 'image-alt'), 'fail');
  });

  test('skipped heading levels are flagged', () => {
    const html = '<html><body><h1>A</h1><h4>B</h4></body></html>';
    assert.equal(statusOf(build(html), 'heading-order'), 'warning');
  });

  test('unlabelled form fields fail', () => {
    const html = '<html><body><form><input type="text" name="q"></form></body></html>';
    assert.equal(statusOf(build(html), 'form-labels'), 'fail');
  });

  test('an aria-label satisfies the label requirement', () => {
    const html = '<html><body><form><input type="text" aria-label="Search"></form></body></html>';
    assert.equal(statusOf(build(html), 'form-labels'), 'pass');
  });
});

describe('GEO and AEO checks', () => {
  test('llms.txt presence is reported', () => {
    assert.equal(statusOf(build(GOOD_HTML), 'llms-txt'), 'pass');
    const absent = { ...RICH_SITE, llmsTxt: { found: false, outcome: 'absent' as const } };
    assert.equal(statusOf(build(GOOD_HTML, { site: absent }), 'llms-txt'), 'warning');
  });

  test('an llms.txt that could not be read is not reported as missing', () => {
    assert.equal(statusOf(build(GOOD_HTML, { site: undefined }), 'llms-txt'), 'info');
  });

  test('blocked AI crawlers are named and fail when widespread', () => {
    const site: SiteResources = {
      ...RICH_SITE,
      robotsTxt: {
        found: true,
        text: [
          'User-agent: GPTBot',
          'Disallow: /',
          '',
          'User-agent: ClaudeBot',
          'Disallow: /',
          '',
          'User-agent: PerplexityBot',
          'Disallow: /',
          '',
          'User-agent: CCBot',
          'Disallow: /',
          '',
          'User-agent: Google-Extended',
          'Disallow: /',
        ].join('\n'),
      },
    };
    const report = build(GOOD_HTML, { site });
    assert.equal(statusOf(report, 'ai-crawler-access'), 'fail');
    assert.ok(report.details.blockedAiCrawlers.length >= 5);
  });

  test('a site-wide disallow blocks AI crawlers through the wildcard group', () => {
    const site: SiteResources = {
      ...RICH_SITE,
      robotsTxt: { found: true, text: 'User-agent: *\nDisallow: /' },
    };
    const report = build(GOOD_HTML, { site });
    assert.equal(statusOf(report, 'robots-txt'), 'fail');
    assert.equal(statusOf(report, 'ai-crawler-access'), 'fail');
  });

  test('the answer opening ignores header and footer paragraphs', () => {
    const html = [
      '<html><body>',
      '<header><p>SEO Readiness Checker</p></header>',
      '<article>',
      '<h1>What is a canonical tag?</h1>',
      '<p>A canonical tag tells search engines which URL is the preferred version of a page, so duplicates consolidate onto one address.</p>',
      '</article>',
      '<footer><p>Some footer text that is long enough to be picked up</p></footer>',
      '</body></html>',
    ].join('');
    const report = build(html);
    const check = report.checks.find((c) => c.id === 'concise-answer')!;
    assert.equal(check.status, 'pass');
    assert.ok(String(check.value).startsWith('A canonical tag'), `picked: ${check.value}`);
  });

  test('question headings and answer opening are detected', () => {
    const report = build(GOOD_HTML);
    assert.equal(statusOf(report, 'question-headings'), 'pass');
    assert.equal(statusOf(report, 'concise-answer'), 'pass');
  });

  test('author and date signals from schema are recognised', () => {
    const report = build(GOOD_HTML);
    assert.equal(statusOf(report, 'author-eeat'), 'pass');
    assert.equal(statusOf(report, 'content-freshness'), 'pass');
  });

  test('stale content is flagged', () => {
    const html = `<html><head><script type="application/ld+json">
      {"@type":"Article","dateModified":"2015-01-01"}
    </script></head><body></body></html>`;
    assert.equal(statusOf(build(html), 'content-freshness'), 'warning');
  });

  test('FAQ schema satisfies the answer schema check', () => {
    const html = `<html><head><script type="application/ld+json">
      {"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"What is SEO?"}]}
    </script></head><body></body></html>`;
    assert.equal(statusOf(build(html), 'answer-schema'), 'pass');
  });

  test('pages without semantic landmarks fail', () => {
    const html = '<html><body><div><h1>Title</h1></div></body></html>';
    assert.equal(statusOf(build(html), 'semantic-structure'), 'fail');
  });
});

describe('what a hostile page can put into a report', () => {
  test('20,000 unique JSON-LD types leave a small report with a short type list', () => {
    const types = Array.from({ length: 20_000 }, (_, i) => `"CustomType${i}"`).join(',');
    const html = GOOD_HTML.replace(
      '</head>',
      `<script type="application/ld+json">{"@type":[${types}]}</script></head>`
    );
    const report = build(html);
    assert.ok(
      report.details.schemaTypes.length <= 20,
      `got ${report.details.schemaTypes.length} types`
    );
    const bytes = JSON.stringify(report).length;
    assert.ok(bytes < 256 * 1024, `report is ${bytes} bytes`);
  });

  test('a very long type name is shortened in the details', () => {
    const html = GOOD_HTML.replace(
      '</head>',
      `<script type="application/ld+json">{"@type":"${'T'.repeat(5000)}"}</script></head>`
    );
    for (const type of build(html).details.schemaTypes)
      assert.ok(type.length <= 81, `${type.length} chars`);
  });

  test('page text quoted in a message is capped like a value', () => {
    const html = GOOD_HTML.replace('content="article"', `content="${'x'.repeat(100_000)}"`);
    const ogType = build(html).checks.find((c) => c.id === 'og-type');
    assert.equal(ogType?.status, 'warning');
    assert.ok((ogType?.message.length ?? 0) <= 520, `message is ${ogType?.message.length} chars`);
    assert.ok(String(ogType?.value ?? '').length <= 520);
  });
});

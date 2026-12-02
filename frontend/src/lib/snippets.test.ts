import test from 'node:test';
import assert from 'node:assert/strict';
import type { CategoryId, CheckStatus, SeoCheck, SeoReport } from '../types/seo';
import {
  SNIPPET_IDS,
  escapeAttr,
  escapeHtmlText,
  snippetFor,
  suggestedTitle,
  toJsonLd,
} from './snippets';

/** A check with only the fields the snippet builders read. */
function check(id: string, status: CheckStatus, value?: string | number): SeoCheck {
  return {
    id,
    status,
    message: '',
    value,
    label: id,
    category: 'meta' as CategoryId,
    weight: 3,
    fix: '',
  };
}

function report(checks: SeoCheck[], finalUrl = 'https://www.acme.example/pricing'): SeoReport {
  return {
    url: finalUrl,
    finalUrl,
    scannedAt: '2026-08-25T00:00:00.000Z',
    cached: false,
    score: 50,
    rating: { band: 'fair', label: 'Fair', summary: '' },
    summary: { passed: 0, warnings: 0, failed: 0, info: 0, total: checks.length },
    categories: [],
    checks,
    recommendations: [],
    details: {
      statusCode: 200,
      redirectChain: [finalUrl],
      loadTimeMs: 100,
      htmlBytes: 1000,
      contentType: 'text/html',
      wordCount: 500,
      headings: { h1: 1, h2: 2, h3: 0, h4: 0, h5: 0, h6: 0 },
      images: { total: 0, withAlt: 0, withoutAlt: 0, withDimensions: 0, lazy: 0 },
      links: { internal: 5, external: 1, nofollow: 0, empty: 0 },
      schemaTypes: [],
      blockedAiCrawlers: [],
    },
  };
}

/** The report shape a snippet is normally built from. */
function typicalReport(): SeoReport {
  return report([
    check('title', 'warning', 'Pricing | Acme'),
    check('h1', 'pass', 'Pricing that scales with your team'),
    check('description', 'fail'),
    check('lang', 'pass', 'en-GB'),
    check('question-headings', 'pass', 'What does it cost? | Can I cancel?'),
  ]);
}

test('returns null for a check that no snippet can fix', () => {
  assert.equal(snippetFor({ id: 'response-time' }, typicalReport()), null);
  assert.equal(snippetFor({ id: 'word-count' }, typicalReport()), null);
  assert.equal(snippetFor({ id: 'robots-meta' }, typicalReport()), null);
});

test('every advertised id builds a snippet with code in it', () => {
  const r = typicalReport();
  for (const id of SNIPPET_IDS) {
    const snippet = snippetFor({ id }, r);
    assert.ok(snippet, `${id} produced no snippet`);
    assert.ok(snippet.code.trim().length > 0, `${id} produced empty code`);
    assert.ok(snippet.where.trim().length > 0, `${id} produced no placement note`);
  }
});

test('the title snippet uses the H1 and appends the hostname brand', () => {
  const snippet = snippetFor({ id: 'title' }, typicalReport());
  assert.equal(snippet?.code, '<title>Pricing that scales with your team | Acme</title>');
});

test('the suggested title stays inside 60 characters', () => {
  const long = report([
    check(
      'h1',
      'pass',
      'How our pricing works for teams of every size and shape across every plan we sell'
    ),
    check('title', 'fail'),
  ]);
  const title = suggestedTitle(long);
  assert.ok(title.length <= 60, `title was ${title.length} characters: ${title}`);
  assert.ok(title.endsWith('| Acme'));
});

test('a page with no title and no H1 falls back to the hostname', () => {
  const bare = report([check('title', 'fail'), check('h1', 'fail')]);
  assert.equal(snippetFor({ id: 'title' }, bare)?.code, '<title>Acme</title>');
});

test('the H1 count value is never mistaken for H1 text', () => {
  const many = report([check('h1', 'warning', 3), check('title', 'fail')]);
  assert.equal(suggestedTitle(many), 'Acme');
});

test('an empty H1 is not used as the title', () => {
  const empty = report([check('h1', 'fail', '(empty)'), check('title', 'fail')]);
  assert.equal(suggestedTitle(empty), 'Acme');
});

test('the description snippet is a single meta tag', () => {
  const snippet = snippetFor({ id: 'description' }, typicalReport());
  assert.match(snippet?.code ?? '', /^<meta name="description" content="[^"]*">$/);
  assert.ok((snippet?.code ?? '').includes('Pricing that scales with your team.'));
});

test('the canonical and viewport snippets are exact', () => {
  const r = typicalReport();
  assert.equal(
    snippetFor({ id: 'canonical' }, r)?.code,
    '<link rel="canonical" href="https://www.acme.example/pricing">'
  );
  assert.equal(
    snippetFor({ id: 'viewport' }, r)?.code,
    '<meta name="viewport" content="width=device-width, initial-scale=1">'
  );
});

test('the social block covers Open Graph and Twitter and reuses existing values', () => {
  const r = report([
    check('title', 'pass', 'Pricing | Acme'),
    check('h1', 'pass', 'Pricing'),
    check('og-title', 'pass', 'Acme pricing'),
    check('og-image', 'fail', '/social/card.png'),
    check('og-type', 'warning', 'webpage'),
    check('twitter-card', 'warning', 'summry_large_image'),
  ]);
  const code = snippetFor({ id: 'og-image-absolute' }, r)?.code ?? '';
  for (const key of [
    'og:title',
    'og:description',
    'og:type',
    'og:url',
    'og:site_name',
    'og:image',
    'og:image:alt',
    'twitter:card',
    'twitter:title',
    'twitter:description',
    'twitter:image',
  ]) {
    assert.ok(code.includes(`"${key}"`), `social block is missing ${key}`);
  }
  // The existing og:title is kept, the relative image is made absolute, and the
  // two invalid vocabulary values are replaced with real ones.
  assert.ok(code.includes('content="Acme pricing"'));
  assert.ok(code.includes('content="https://www.acme.example/social/card.png"'));
  assert.ok(code.includes('<meta property="og:type" content="website">'));
  assert.ok(code.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.ok(!code.includes('webpage'));
  assert.ok(!code.includes('summry_large_image'));
});

test('every social id maps to the same complete block', () => {
  const r = typicalReport();
  const ids = SNIPPET_IDS.filter((id) => id.startsWith('og-') || id.startsWith('twitter-'));
  assert.equal(ids.length, 10);
  const first = snippetFor({ id: ids[0] }, r)?.code;
  for (const id of ids) assert.equal(snippetFor({ id }, r)?.code, first);
});

test('the JSON-LD block carries Organization and WebSite and parses', () => {
  const snippet = snippetFor({ id: 'structured-data' }, typicalReport());
  const code = snippet?.code ?? '';
  assert.ok(code.startsWith('<script type="application/ld+json">'));
  assert.ok(code.endsWith('</script>'));
  const json = code.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
  const parsed = JSON.parse(json) as { '@graph': Array<Record<string, unknown>> };
  assert.deepEqual(
    parsed['@graph'].map((node) => node['@type']),
    ['Organization', 'WebSite']
  );
  assert.equal(parsed['@graph'][0].url, 'https://www.acme.example/');
  assert.equal(parsed['@graph'][1].inLanguage, 'en-GB');
});

test('the FAQ skeleton reuses real question headings when the page has them', () => {
  const code = snippetFor({ id: 'answer-schema' }, typicalReport())?.code ?? '';
  const parsed = JSON.parse(code.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')) as {
    '@type': string;
    mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }>;
  };
  assert.equal(parsed['@type'], 'FAQPage');
  assert.deepEqual(
    parsed.mainEntity.map((q) => q.name),
    ['What does it cost?', 'Can I cancel?']
  );
});

test('the FAQ skeleton falls back to placeholder questions', () => {
  const r = report([check('question-headings', 'warning')]);
  const code = snippetFor({ id: 'answer-schema' }, r)?.code ?? '';
  const parsed = JSON.parse(code.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')) as {
    mainEntity: Array<{ name: string }>;
  };
  assert.equal(parsed.mainEntity.length, 2);
  assert.ok(parsed.mainEntity[0].name.endsWith('?'));
});

test('the robots.txt line is absolute and single line', () => {
  const snippet = snippetFor({ id: 'sitemap' }, typicalReport());
  assert.equal(snippet?.code, 'Sitemap: https://www.acme.example/sitemap.xml');
  assert.equal(snippet?.language, 'text');
});

test('the llms.txt starter uses the brand, the summary and the page headings', () => {
  const r = report([
    check('title', 'pass', 'Pricing | Acme'),
    check('h1', 'pass', 'Pricing that scales'),
    check('description', 'pass', 'Acme charges per seat with no minimum.'),
    check('question-headings', 'pass', 'What does it cost? | Can I cancel?'),
  ]);
  const code = snippetFor({ id: 'llms-txt' }, r)?.code ?? '';
  assert.ok(code.startsWith('# Acme\n'));
  assert.ok(code.includes('> Acme charges per seat with no minimum.'));
  assert.ok(code.includes('[Pricing | Acme](<https://www.acme.example/pricing>)'));
  assert.ok(code.includes('- What does it cost?'));
  assert.ok(code.includes('[Sitemap](<https://www.acme.example/sitemap.xml>)'));
});

test('the hreflang block names the page itself and x-default', () => {
  const code = snippetFor({ id: 'hreflang' }, typicalReport())?.code ?? '';
  assert.ok(
    code.includes('<link rel="alternate" hreflang="en-GB" href="https://www.acme.example/pricing">')
  );
  assert.ok(code.includes('hreflang="x-default" href="https://www.acme.example/pricing"'));
  assert.equal(code.split('\n').length, 3);
});

/* ------------------------------------------------------------------ */
/* Escaping: every interpolated value comes from the scanned page      */
/* ------------------------------------------------------------------ */

test('escapeHtmlText and escapeAttr neutralise markup and quotes', () => {
  assert.equal(escapeHtmlText('<script>a & b</script>'), '&lt;script&gt;a &amp; b&lt;/script&gt;');
  assert.equal(escapeAttr('a "b" \'c\''), 'a &quot;b&quot; &#39;c&#39;');
});

test('a title carrying a script tag cannot break out of the title element', () => {
  const hostile = report([
    check('h1', 'pass', 'Buy "now" </title><script>alert(1)</script>'),
    check('title', 'fail'),
  ]);
  const code = snippetFor({ id: 'title' }, hostile)?.code ?? '';
  assert.ok(!code.includes('<script'));
  assert.ok(!code.includes('</title><'));
  assert.equal(code.match(/</g)?.length, 2, 'only the opening and closing title tag may contain <');
});

test('a hostile title cannot escape a meta content attribute', () => {
  const hostile = report([
    check('h1', 'pass', 'Cheap "> <script>alert(1)</script>'),
    check('title', 'fail'),
    check('description', 'fail'),
  ]);
  for (const id of ['description', 'og-title', 'canonical']) {
    const code = snippetFor({ id }, hostile)?.code ?? '';
    assert.ok(!code.includes('<script'), `${id} leaked a script tag`);
    assert.ok(!/content="[^"]*"[^>]*"/.test(code), `${id} leaked a quote out of the attribute`);
  }
});

test('toJsonLd escapes the characters that could end the script block', () => {
  const encoded = toJsonLd({ name: '</script><img src=x onerror=alert(1)> & more' });
  assert.ok(!encoded.includes('<'));
  assert.ok(!encoded.includes('>'));
  assert.ok(!encoded.includes('&'));
  assert.equal(JSON.parse(encoded).name, '</script><img src=x onerror=alert(1)> & more');
});

test('a hostile page title cannot close the JSON-LD script block', () => {
  const hostile = report([
    check('title', 'pass', 'Shop </script><script>alert(1)</script> | Acme'),
  ]);
  for (const id of ['structured-data', 'answer-schema']) {
    const code = snippetFor({ id }, hostile)?.code ?? '';
    const inner = code.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    assert.ok(!inner.includes('</script'), `${id} left a closing script tag in the JSON`);
    assert.doesNotThrow(() => JSON.parse(inner), `${id} produced invalid JSON`);
  }
});

test('a multi-line value cannot forge extra lines in a text file', () => {
  const hostile = report([
    check('title', 'pass', 'Acme\nUser-agent: *\nDisallow: /'),
    check('description', 'pass', 'One line\nSitemap: https://evil.example/sitemap.xml'),
  ]);
  // The page text still appears, but only inside the line it belongs to: no
  // line of the generated file starts with a directive the page supplied.
  const llms = snippetFor({ id: 'llms-txt' }, hostile)?.code ?? '';
  for (const line of llms.split('\n')) {
    assert.ok(
      !/^(user-agent|disallow|allow|sitemap):/i.test(line),
      `forged directive line: ${line}`
    );
  }
  const robots = snippetFor({ id: 'sitemap' }, hostile)?.code ?? '';
  assert.equal(robots.split('\n').length, 1);
});

test('a markdown link label cannot break the llms.txt link', () => {
  const hostile = report([check('title', 'pass', 'Deals [x](https://evil.example) <b>')]);
  const code = snippetFor({ id: 'llms-txt' }, hostile)?.code ?? '';
  const bullet = code.split('\n').find((line) => line.startsWith('- [Deals')) ?? '';
  // Both brackets are escaped, so the label runs to the real closing bracket and
  // the address the page supplied stays inert text.
  assert.equal(
    bullet,
    '- [Deals \\[x\\](https://evil.example) \\<b\\>](<https://www.acme.example/pricing>): Deals \\[x\\](https://evil.example) \\<b\\>'
  );
});

test('an unparseable final URL still produces pasteable markup', () => {
  const broken = report([check('title', 'pass', 'Acme')], 'not a url');
  assert.equal(
    snippetFor({ id: 'canonical' }, broken)?.code,
    '<link rel="canonical" href="https://example.com/">'
  );
});

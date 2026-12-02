import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePage } from '../services/seoScanner.js';
import type { CheckResult, SeoReport } from '../types/seo.js';

function build(html: string, finalUrl = 'https://example.com/page'): SeoReport {
  return analyzePage({
    html,
    finalUrl,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    statusCode: 200,
    redirectChain: [finalUrl],
    loadTimeMs: 300,
  });
}

function checkOf(report: SeoReport, id: string): CheckResult {
  const check = report.checks.find((c) => c.id === id);
  assert.ok(check, `expected a check with id "${id}"`);
  return check;
}

/** Wraps head markup in a document the scanner will accept. */
function head(inner: string): string {
  return `<!doctype html><html lang="en"><head>${inner}</head><body><p>Body copy.</p></body></html>`;
}

describe('robots meta directives', () => {
  test('content="none" fails because it means noindex, nofollow', () => {
    const check = checkOf(build(head('<meta name="robots" content="none">')), 'robots-meta');
    assert.equal(check.status, 'fail');
    assert.match(check.message, /none/);
  });

  test('content="NOINDEX" fails whatever the case', () => {
    assert.equal(
      checkOf(build(head('<meta name="robots" content="NOINDEX">')), 'robots-meta').status,
      'fail'
    );
  });

  test('none is found among other directives', () => {
    const html = head('<meta name="robots" content="max-snippet:-1, none">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'fail');
  });

  test('none on the googlebot tag fails even when the robots tag is permissive', () => {
    const html = head('<meta name="robots" content="all"><meta name="googlebot" content="none">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'fail');
  });

  test('a directive that merely contains the word none still passes', () => {
    const html = head('<meta name="robots" content="notranslate, noneofthese">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'pass');
  });

  test('index, follow passes', () => {
    assert.equal(
      checkOf(build(head('<meta name="robots" content="index, follow">')), 'robots-meta').status,
      'pass'
    );
  });

  test('a space separated list is tokenized too', () => {
    const html = head('<meta name="robots" content="noindex nofollow">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'fail');
  });

  test('nofollow alone stays a warning', () => {
    assert.equal(
      checkOf(build(head('<meta name="robots" content="nofollow">')), 'robots-meta').status,
      'warning'
    );
  });

  test('an expired unavailable_after fails', () => {
    const html = head('<meta name="robots" content="unavailable_after: 2020-01-01">');
    const check = checkOf(build(html), 'robots-meta');
    assert.equal(check.status, 'fail');
    assert.match(check.message, /unavailable_after/);
  });

  test('an unavailable_after in the future passes', () => {
    const html = head('<meta name="robots" content="unavailable_after: 2099-01-01">');
    assert.equal(checkOf(build(html), 'robots-meta').status, 'pass');
  });

  test('no robots tag still passes on the index, follow default', () => {
    assert.equal(checkOf(build(head('')), 'robots-meta').status, 'pass');
  });
});

describe('canonical target comparison', () => {
  test('a canonical on the same address passes', () => {
    const html = head('<link rel="canonical" href="https://example.com/page">');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });

  test('a canonical pointing at page one of a paginated set does not pass', () => {
    const html = head('<link rel="canonical" href="https://example.com/page?page=1">');
    const check = checkOf(build(html, 'https://example.com/page?page=7'), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /query string/);
  });

  test('a scheme mismatch is named', () => {
    const html = head('<link rel="canonical" href="http://example.com/page">');
    const check = checkOf(build(html), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /scheme/);
  });

  test('a path that differs only in case is named', () => {
    const html = head('<link rel="canonical" href="https://example.com/PAGE">');
    const check = checkOf(build(html), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /path/);
  });

  test('a different host is named', () => {
    const html = head('<link rel="canonical" href="https://other.com/page">');
    const check = checkOf(build(html), 'canonical-self');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /host/);
  });

  test('every differing component is listed at once', () => {
    const html = head('<link rel="canonical" href="http://other.com/elsewhere?a=1">');
    const check = checkOf(build(html), 'canonical-self');
    assert.match(check.message, /scheme and host and path and query string differ/);
  });

  test('a trailing slash alone is not a difference', () => {
    const html = head('<link rel="canonical" href="https://example.com/page/">');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });

  test('the same query in a different order is not a difference', () => {
    const html = head('<link rel="canonical" href="https://example.com/page?b=2&a=1">');
    const check = checkOf(build(html, 'https://example.com/page?a=1&b=2'), 'canonical-self');
    assert.equal(check.status, 'pass');
  });

  test('www is still treated as the same host', () => {
    const html = head('<link rel="canonical" href="https://www.example.com/page">');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });
});

describe('attribute matching follows HTML rules', () => {
  const description =
    'This meta description is long enough to satisfy the recommended one hundred and twenty to one hundred sixty character range for snippets.';

  test('name="Description" reads the same as the lower case form', () => {
    const upper = checkOf(
      build(head(`<meta name="Description" content="${description}">`)),
      'description'
    );
    const lower = checkOf(
      build(head(`<meta name="description" content="${description}">`)),
      'description'
    );
    assert.equal(upper.status, lower.status);
    assert.equal(upper.status, 'pass');
  });

  test('name="Viewport" is detected', () => {
    const html = head('<meta name="Viewport" content="width=device-width, initial-scale=1">');
    assert.equal(checkOf(build(html), 'viewport').status, 'pass');
  });

  test('name="ROBOTS" with noindex fails', () => {
    assert.equal(
      checkOf(build(head('<meta name="ROBOTS" content="noindex">')), 'robots-meta').status,
      'fail'
    );
  });

  test('name="Keywords" is flagged as obsolete', () => {
    assert.equal(
      checkOf(build(head('<meta name="Keywords" content="seo, tools">')), 'meta-keywords').status,
      'warning'
    );
  });

  test('rel="alternate canonical" counts as a canonical', () => {
    const html = head('<link rel="alternate canonical" href="https://example.com/page">');
    assert.equal(checkOf(build(html), 'canonical').status, 'pass');
    assert.equal(checkOf(build(html), 'canonical-self').status, 'pass');
  });
});

describe('title tag count', () => {
  test('a page with no title gets no free pass for having exactly one', () => {
    const report = build(
      '<!doctype html><html lang="en"><head></head><body><p>Body copy.</p></body></html>'
    );
    assert.equal(checkOf(report, 'title').status, 'fail');
    assert.equal(checkOf(report, 'title-single').status, 'info');
  });

  test('two title tags fail', () => {
    const report = build(
      head('<title>One title for this page</title><title>And a second one</title>')
    );
    assert.equal(checkOf(report, 'title-single').status, 'fail');
  });

  test('an SVG icon title is not a document title', () => {
    const html = `<!doctype html><html lang="en"><head><title>Pricing that scales with your team</title></head>
      <body><svg><title>Close menu</title><path d=""/></svg><p>Body copy.</p></body></html>`;
    assert.equal(checkOf(build(html), 'title-single').status, 'pass');
  });

  test('a page whose only title is an SVG tooltip has no title', () => {
    const html =
      '<!doctype html><html><head></head><body><svg><title>Logo</title></svg></body></html>';
    const report = build(html);
    assert.equal(checkOf(report, 'title').status, 'fail');
    assert.equal(checkOf(report, 'title-single').status, 'info');
  });

  test('a title outside the head is named as misplaced', () => {
    const html =
      '<!doctype html><html><head></head><body><title>A title placed in the body</title></body></html>';
    const check = checkOf(build(html), 'title-single');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /outside the head/);
  });
});

describe('description with empty duplicates', () => {
  const good =
    'This meta description is long enough to satisfy the recommended one hundred and twenty to one hundred sixty character range for snippets.';

  test('an empty first tag does not hide the real description behind it', () => {
    const check = checkOf(
      build(
        head(`<meta name="description" content=""><meta name="description" content="${good}">`)
      ),
      'description'
    );
    assert.equal(check.status, 'pass');
    assert.equal(check.value, good);
    assert.match(check.message, /empty duplicate/);
  });

  test('a description tag that is present but empty says so', () => {
    const check = checkOf(build(head('<meta name="description" content="   ">')), 'description');
    assert.equal(check.status, 'fail');
    assert.match(check.message, /empty/);
  });

  test('two real descriptions still warn', () => {
    const check = checkOf(
      build(
        head(
          `<meta name="description" content="${good}"><meta name="description" content="Another one">`
        )
      ),
      'description'
    );
    assert.equal(check.status, 'warning');
    assert.match(check.message, /2 meta descriptions/);
  });
});

describe('charset declaration', () => {
  function charsetCheck(html: string, contentType?: string): CheckResult {
    const headers: Record<string, string> =
      contentType === undefined ? {} : { 'content-type': contentType };
    return checkOf(analyzePage({ html, finalUrl: 'https://example.com/page', headers }), 'charset');
  }
  const bare = head('<title>No charset in the markup at all</title>');

  test('UTF-8 declared only in the Content-Type header passes', () => {
    const check = charsetCheck(bare, 'text/html; charset=UTF-8');
    assert.equal(check.status, 'pass');
    assert.match(check.message, /header/);
  });

  test('the utf8 alias in a meta tag passes', () => {
    assert.equal(charsetCheck(head('<meta charset="utf8">')).status, 'pass');
  });

  test('the utf8 alias in an http-equiv tag passes', () => {
    const html = head('<meta http-equiv="Content-Type" content="text/html; charset=utf8">');
    assert.equal(charsetCheck(html).status, 'pass');
  });

  test('a header naming another encoding outranks a UTF-8 meta tag and is named', () => {
    const check = charsetCheck(head('<meta charset="utf-8">'), 'text/html; charset=windows-1251');
    assert.equal(check.status, 'warning');
    assert.match(check.message, /windows-1251/);
  });

  test('no declaration anywhere is still a warning', () => {
    assert.equal(charsetCheck(bare, 'text/html').status, 'warning');
  });
});

describe('CJK titles and descriptions are measured by width', () => {
  test('a 24 character Chinese title fills the width of a 48 character one and passes', () => {
    const title = '手冲咖啡入门指南在家冲出一杯好咖啡的完整步骤和技巧';
    const check = checkOf(build(head(`<title>${title}</title>`)), 'title');
    assert.equal(check.status, 'pass', check.message);
    assert.match(check.message, /as wide as \d+ Latin characters/);
  });

  test('a short Chinese title still warns', () => {
    assert.equal(checkOf(build(head('<title>手冲咖啡</title>')), 'title').status, 'warning');
  });

  test('a 70 character Chinese description passes', () => {
    const description =
      '本文介绍在家冲手冲咖啡所需的器具、粉水比例、研磨粗细与注水手法，并给出一份可以照着做的四分钟冲煮流程，帮助新手稳定地冲出一杯干净、甜感明显的咖啡。';
    const check = checkOf(
      build(head(`<meta name="description" content="${description}">`)),
      'description'
    );
    assert.equal(check.status, 'pass', check.message);
  });

  test('English lengths are unchanged and carry no width note', () => {
    const check = checkOf(
      build(head('<title>Pricing that scales with your growing team</title>')),
      'title'
    );
    assert.equal(check.status, 'pass');
    assert.doesNotMatch(check.message, /wide/);
  });
});

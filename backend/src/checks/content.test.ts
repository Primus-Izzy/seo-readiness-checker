import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { CheckResult } from '../types/seo.js';
import { buildContext, type ContextInput } from './context.js';
import { contentChecks } from './content.js';

const FINAL_URL = 'https://example.com/page';

function run(body: string, overrides: Partial<ContextInput> = {}): CheckResult[] {
  return contentChecks(
    buildContext({
      html: `<!doctype html><html><body>${body}</body></html>`,
      finalUrl: FINAL_URL,
      ...overrides,
    })
  );
}

function check(body: string, id: string, overrides: Partial<ContextInput> = {}): CheckResult {
  const found = run(body, overrides).find((c) => c.id === id);
  assert.ok(found, `expected a check with id "${id}"`);
  return found;
}

const LONG_TEXT = Array.from({ length: 340 }, (_, i) => `word${i}`).join(' ');
const MEDIUM_TEXT = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');

describe('h1 text, not just the element (T14)', () => {
  test('an H1 holding only an undescribed image does not pass', () => {
    const result = check('<h1><img src="logo.png" alt=""></h1>', 'h1');
    assert.notEqual(result.status, 'pass');
    assert.equal(result.status, 'fail');
    assert.notEqual(result.value, '');
  });

  test('an H1 holding only whitespace does not pass', () => {
    assert.equal(check('<h1>   </h1>', 'h1').status, 'fail');
    assert.equal(check('<h1><span> </span></h1>', 'h1').status, 'fail');
  });

  test('an H1 holding only an svg logo does not pass', () => {
    assert.equal(check('<h1><svg><title>Acme</title></svg></h1>', 'h1').status, 'fail');
  });

  test('an image alt inside the H1 counts as the heading text', () => {
    const result = check('<h1><img src="logo.png" alt="Acme pricing"></h1>', 'h1');
    assert.equal(result.status, 'pass');
    assert.equal(result.value, 'Acme pricing');
  });

  test('an empty alt is skipped in favour of a later described image', () => {
    const result = check(
      '<h1><img src="a.png" alt=""><img src="b.png" alt="Acme pricing"></h1>',
      'h1'
    );
    assert.equal(result.status, 'pass');
    assert.equal(result.value, 'Acme pricing');
  });

  test('an aria-label counts as the heading text', () => {
    const result = check('<h1 aria-label="Acme pricing"><svg></svg></h1>', 'h1');
    assert.equal(result.status, 'pass');
    assert.equal(result.value, 'Acme pricing');
  });

  test('a normal H1 still passes with its collapsed text', () => {
    const result = check('<h1>  How do you\n audit a page?  </h1>', 'h1');
    assert.equal(result.status, 'pass');
    assert.equal(result.value, 'How do you audit a page?');
  });

  test('no H1 fails and more than one warns', () => {
    assert.equal(check('<p>text</p>', 'h1').status, 'fail');
    const many = check('<h1>One</h1><h1>Two</h1>', 'h1');
    assert.equal(many.status, 'warning');
    assert.equal(many.value, 2);
  });
});

describe('inert markup is not content (T14)', () => {
  test('an H1 inside a template does not count as a second H1', () => {
    const result = check('<template><h1>Templated</h1></template><h1>Real</h1>', 'h1');
    assert.equal(result.status, 'pass');
    assert.equal(result.value, 'Real');
  });

  test('a template H1 on its own leaves the page with no H1', () => {
    assert.equal(check('<template><h1>Templated</h1></template><p>text</p>', 'h1').status, 'fail');
  });

  test('a templated H2 does not count as a section', () => {
    const result = check(
      '<h1>Real</h1><template><h2>Templated</h2></template>',
      'heading-structure'
    );
    assert.equal(result.status, 'warning');
    assert.equal(result.value, 'H1: 1');
  });

  test('the heading summary counts the same elements the H1 verdict does', () => {
    const results = run(
      '<template><h1>Templated</h1><h2>Templated</h2></template><h1>Real</h1><h2>Section</h2>'
    );
    assert.equal(results.find((c) => c.id === 'h1')?.status, 'pass');
    assert.equal(results.find((c) => c.id === 'heading-structure')?.value, 'H1: 1, H2: 1');
  });
});

describe('heading structure branches', () => {
  test('an H1 with H2 sections passes', () => {
    assert.equal(check('<h1>A</h1><h2>B</h2>', 'heading-structure').status, 'pass');
  });

  test('subheadings with no H1 say so instead of claiming no hierarchy', () => {
    const result = check('<h2>A</h2><h3>B</h3>', 'heading-structure');
    assert.equal(result.status, 'fail');
    assert.equal(result.value, 'H2: 1, H3: 1');
    assert.match(result.message, /H1/);
  });

  test('a page with no headings at all reports none', () => {
    const result = check('<p>text</p>', 'heading-structure');
    assert.equal(result.status, 'fail');
    assert.equal(result.value, 'none');
  });
});

describe('word count at and around zero (T14)', () => {
  test('a page with no visible text gets the zero message, not "0 words"', () => {
    const result = check('<div><span></span></div>', 'word-count');
    assert.equal(result.status, 'fail');
    assert.equal(result.value, 0);
    assert.doesNotMatch(result.message, /0 words/);
  });

  test('one word reads as singular', () => {
    const result = check('<p>Soon</p>', 'word-count');
    assert.equal(result.status, 'fail');
    assert.match(result.message, /\(1 word\)/);
  });

  test('the thin and healthy branches still fire', () => {
    assert.equal(check(`<p>${MEDIUM_TEXT}</p>`, 'word-count').status, 'warning');
    assert.equal(check(`<p>${LONG_TEXT}</p>`, 'word-count').status, 'pass');
  });
});

describe('text to HTML ratio (T14)', () => {
  test('an empty response is not scored as 0%', () => {
    const result = contentChecks(buildContext({ html: '', finalUrl: FINAL_URL })).find(
      (c) => c.id === 'text-ratio'
    );
    assert.ok(result);
    assert.equal(result.status, 'info');
  });

  test('markup with no text at all fails with an honest message', () => {
    const result = check('<div><span></span></div>', 'text-ratio');
    assert.equal(result.status, 'fail');
    assert.equal(result.value, '0%');
    assert.match(result.message, /no visible text/);
  });

  test('2.6% fails instead of rounding up into the warning band', () => {
    // 26 text bytes in a 1,000 byte payload. Math.round(2.6) is 3, which is the
    // warning threshold, so the old rounding-first comparison warned here.
    const result = check('<p>abcdefghijklmnopqrstuvwxyz</p>', 'text-ratio', { htmlBytes: 1000 });
    assert.equal(result.status, 'fail');
    assert.equal(result.value, '2.6%');
  });

  test('9.6% warns instead of rounding up into a pass', () => {
    const text = 'abcdefghij'.repeat(9) + 'abcdef';
    assert.equal(text.length, 96);
    const result = check(`<p>${text}</p>`, 'text-ratio', { htmlBytes: 1000 });
    assert.equal(result.status, 'warning');
    assert.equal(result.value, '9.6%');
  });

  test('a healthy ratio still passes and reads as a whole number', () => {
    const text = 'abcdefghij'.repeat(20);
    const result = check(`<p>${text}</p>`, 'text-ratio', { htmlBytes: 1000 });
    assert.equal(result.status, 'pass');
    assert.equal(result.value, '20%');
  });
});

describe('internal links at zero', () => {
  test('three internal links pass', () => {
    const body = '<a href="/a">Guide</a><a href="/b">Pricing</a><a href="/c">About</a>';
    assert.equal(check(body, 'internal-links').status, 'pass');
  });

  test('one internal link reads as singular', () => {
    const result = check('<a href="/a">Guide</a>', 'internal-links');
    assert.equal(result.status, 'warning');
    assert.match(result.message, /Only 1 internal link\./);
  });

  test('external links only are named as such', () => {
    const body =
      '<a href="https://elsewhere.test/a">One</a><a href="https://elsewhere.test/b">Two</a>';
    const result = check(body, 'internal-links');
    assert.equal(result.status, 'fail');
    assert.match(result.message, /2 external links/);
  });

  test('no links at all is a dead end', () => {
    const result = check('<p>text</p>', 'internal-links');
    assert.equal(result.status, 'fail');
    assert.match(result.message, /No links found at all/);
  });
});

describe('anchor quality (T14 and T20)', () => {
  test('a page with no links has nothing to evaluate', () => {
    assert.equal(check('<p>text</p>', 'anchor-quality').status, 'info');
  });

  test('descriptive anchors pass', () => {
    const body = '<a href="/a">Read the pricing guide</a><a href="/b">Book a demo</a>';
    const result = check(body, 'anchor-quality');
    assert.equal(result.status, 'pass');
    assert.equal(result.value, 0);
  });

  test('an anchor whose only content is a described image is not counted as empty', () => {
    const body = '<a href="/a"><img src="a.png" alt="Read the pricing guide"></a>';
    const result = check(body, 'anchor-quality');
    assert.equal(result.status, 'pass');
  });

  test('an anchor holding only whitespace counts as unreadable', () => {
    const result = check('<a href="/a">   </a>', 'anchor-quality');
    assert.notEqual(result.status, 'pass');
    assert.equal(result.value, 1);
    assert.match(result.message, /1 with no readable text/);
  });

  test('an anchor whose image alt is empty counts as unreadable', () => {
    const result = check('<a href="/a"><img src="a.png" alt=""></a>', 'anchor-quality');
    assert.notEqual(result.status, 'pass');
    assert.equal(result.value, 1);
  });

  test('the message names only the counts that are above zero', () => {
    const body =
      '<a href="/a">click here</a><a href="/b">read more</a><a href="/c">Real pricing guide</a>';
    const result = check(body, 'anchor-quality');
    assert.equal(result.value, 2);
    assert.doesNotMatch(result.message, /\b0 /);
    assert.match(result.message, /2 with vague wording/);
  });

  test('four weak anchors among many warn rather than fail', () => {
    const good = Array.from(
      { length: 30 },
      (_, i) => `<a href="/p${i}">Product page ${i}</a>`
    ).join('');
    const weak =
      '<a href="/a">click here</a><a href="/b">read more</a><a href="/c">more</a><a href="/d">here</a>';
    const result = check(good + weak, 'anchor-quality');
    assert.equal(result.value, 4);
    assert.equal(result.status, 'warning');
  });

  test('a page where every anchor is weak still fails', () => {
    const body = `<a href="/a">click here</a><a href="/b">read more</a>
      <a href="/c"></a><a href="/d">more</a><a href="/e">here</a>`;
    const result = check(body, 'anchor-quality');
    assert.equal(result.value, 5);
    assert.equal(result.status, 'fail');
  });
});

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildContext } from './context.js';
import { accessibilityChecks } from './accessibility.js';
import type { CheckResult } from '../types/seo.js';

function check(body: string, id: string): CheckResult {
  const html = `<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`;
  const results = accessibilityChecks(buildContext({ html, finalUrl: 'https://example.com/page' }));
  const result = results.find((c) => c.id === id);
  assert.ok(result, `expected a check with id "${id}"`);
  return result;
}

describe('image alt text', () => {
  test('an alt of only whitespace counts as missing, not as a description', () => {
    const result = check('<img src="a.png" alt="   ">', 'image-alt');
    assert.equal(result.status, 'warning');
    assert.match(result.message, /1 of 1 images have no alt text/);
    assert.match(result.message, /only whitespace/);
  });

  test('whitespace alt and absent alt are counted together', () => {
    const result = check(
      '<img src="a.png" alt=" "><img src="b.png" alt="\n\t"><img src="c.png"><img src="d.png" alt="A cat">',
      'image-alt'
    );
    assert.equal(result.status, 'fail');
    assert.equal(result.value, 3);
    assert.match(
      result.message,
      /3 of 4 images have no alt text, including 2 whose alt is only whitespace/
    );
  });

  test('an empty alt is decorative and still passes', () => {
    const result = check('<img src="a.png" alt=""><img src="b.png" alt="A cat">', 'image-alt');
    assert.equal(result.status, 'pass');
    assert.match(result.message, /decoration/);
  });

  test('described images pass without mentioning decoration', () => {
    const result = check('<img src="a.png" alt="A cat">', 'image-alt');
    assert.equal(result.status, 'pass');
    assert.equal(result.message, 'All 1 images have alt text');
  });

  test('a page with no images reports nothing to measure', () => {
    assert.equal(check('<p>hi</p>', 'image-alt').status, 'info');
  });
});

describe('heading order', () => {
  test('a single skip names the heading it lands on', () => {
    const result = check('<h1>Home</h1><h4>Pricing</h4>', 'heading-order');
    assert.equal(result.status, 'warning');
    assert.equal(result.message, 'Heading levels skip from H1 to H4 ("Pricing")');
    assert.equal(result.value, 'H1 to H4 ("Pricing")');
  });

  test('several skips are listed so each one can be found', () => {
    const result = check(
      '<h1>Home</h1><h3>Plans</h3><h2>FAQ</h2><h5>Refunds</h5>',
      'heading-order'
    );
    assert.equal(result.status, 'warning');
    assert.equal(
      result.message,
      '2 skipped heading levels: H1 to H3 ("Plans"), H2 to H5 ("Refunds")'
    );
  });

  test('more than three skips end with a count', () => {
    const body = ['A', 'B', 'C', 'D'].map((t) => `<h1>${t}1</h1><h3>${t}3</h3>`).join('');
    const result = check(body, 'heading-order');
    assert.match(result.message, /4 skipped heading levels: .* and 1 more$/);
  });

  test('a heading with no text is described as such', () => {
    const result = check('<h1>Home</h1><h3><img src="a.png" alt=""></h3>', 'heading-order');
    assert.equal(result.message, 'Heading levels skip from H1 to H3, which has no text');
  });

  test('headings in order pass', () => {
    assert.equal(check('<h1>A</h1><h2>B</h2><h3>C</h3><h2>D</h2>', 'heading-order').status, 'pass');
  });
});

describe('form labels', () => {
  test('a label wrapping the control counts', () => {
    assert.equal(check('<label>Email <input type="email"></label>', 'form-labels').status, 'pass');
  });

  test('a wrapping label with no text of its own does not count', () => {
    const result = check('<label><input type="email"></label>', 'form-labels');
    assert.equal(result.status, 'fail');
    assert.equal(result.value, 1);
  });

  test('a wrapping label is not credited with the text of the select it wraps', () => {
    assert.equal(
      check('<label><select><option>Blue</option></select></label>', 'form-labels').status,
      'fail'
    );
  });

  test('a label pointing at the control counts, but only when it says something', () => {
    assert.equal(
      check('<label for="q">Search</label><input id="q">', 'form-labels').status,
      'pass'
    );
    assert.equal(check('<label for="q"></label><input id="q">', 'form-labels').status, 'fail');
  });

  test('aria-labelledby pointing at a missing id is not a label', () => {
    const result = check('<input aria-labelledby="gone">', 'form-labels');
    assert.equal(result.status, 'fail');
    assert.match(result.message, /1 of 1 form field\(s\) have no accessible label/);
  });

  test('aria-labelledby pointing at real text is a label', () => {
    assert.equal(
      check('<span id="lbl">Search</span><input aria-labelledby="lbl">', 'form-labels').status,
      'pass'
    );
  });

  test('an empty aria-label is not a label', () => {
    assert.equal(check('<input aria-label="  ">', 'form-labels').status, 'fail');
  });

  test('an image button is named by its alt', () => {
    assert.equal(
      check('<input type="image" src="go.png" alt="Search">', 'form-labels').status,
      'pass'
    );
    assert.equal(check('<input type="image" src="go.png">', 'form-labels').status, 'fail');
    assert.equal(check('<input type="image" src="go.png" alt="">', 'form-labels').status, 'fail');
  });

  test('a push button is named by its value', () => {
    assert.equal(check('<input type="button" value="Open">', 'form-labels').status, 'pass');
    assert.equal(check('<input type="button">', 'form-labels').status, 'fail');
    assert.equal(check('<input type="button" aria-label="Open">', 'form-labels').status, 'pass');
  });

  test('submit, reset and hidden fields are not counted', () => {
    assert.equal(
      check(
        '<input type="submit"><input type="reset"><input type="hidden" name="csrf">',
        'form-labels'
      ).status,
      'info'
    );
  });

  test('fields inside a template are inert and are not counted', () => {
    assert.equal(
      check('<template><input name="q"></template><p>hi</p>', 'form-labels').status,
      'info'
    );
  });
});

describe('table headers', () => {
  test('a th in a nested table does not stand in for the outer table', () => {
    const result = check(
      '<table><tr><td><table><tr><th>Name</th></tr><tr><td>Ada</td></tr></table></td></tr></table>',
      'table-headers'
    );
    assert.equal(result.status, 'warning');
    assert.equal(result.value, 1);
    assert.match(result.message, /1 of 2 table\(s\) have no th header cells of their own/);
  });

  test('each table with its own th passes', () => {
    const result = check(
      '<table><tr><th>Outer</th></tr><tr><td><table><tr><th>Inner</th></tr></table></td></tr></table>',
      'table-headers'
    );
    assert.equal(result.status, 'pass');
    assert.match(result.message, /All 2 table\(s\)/);
  });

  test('a table marked as presentation is not asked for headers', () => {
    assert.equal(
      check('<table role="presentation"><tr><td>x</td></tr></table>', 'table-headers').status,
      'info'
    );
  });

  test('a page with no tables reports nothing to measure', () => {
    assert.equal(check('<p>hi</p>', 'table-headers').status, 'info');
  });
});

describe('iframe titles', () => {
  test('aria-label names the frame as well as title does', () => {
    assert.equal(
      check('<iframe src="/a" aria-label="Sales video"></iframe>', 'iframe-title').status,
      'pass'
    );
    assert.equal(
      check('<iframe src="/a" title="Sales video"></iframe>', 'iframe-title').status,
      'pass'
    );
  });

  test('aria-labelledby counts only when the id it points at exists', () => {
    assert.equal(
      check(
        '<h2 id="cap">Sales video</h2><iframe src="/a" aria-labelledby="cap"></iframe>',
        'iframe-title'
      ).status,
      'pass'
    );
    assert.equal(
      check('<iframe src="/a" aria-labelledby="gone"></iframe>', 'iframe-title').status,
      'warning'
    );
  });

  test('an unnamed frame is reported with both attributes named', () => {
    const result = check(
      '<iframe src="/a"></iframe><iframe src="/b" title="Map"></iframe>',
      'iframe-title'
    );
    assert.equal(result.status, 'warning');
    assert.equal(result.message, '1 of 2 iframe(s) have no title or aria-label');
  });

  test('an empty title is not a title', () => {
    assert.equal(check('<iframe src="/a" title="   "></iframe>', 'iframe-title').status, 'warning');
  });
});

describe('inert template markup', () => {
  test('a skipped level inside a template is not a skipped level on the page', () => {
    assert.equal(
      check('<h1>Title</h1><h2>Section</h2><template><h5>Card</h5></template>', 'heading-order')
        .status,
      'pass'
    );
  });

  test('an unlabelled image inside a template does not fail image alt', () => {
    assert.equal(
      check('<img src="a.png" alt="Chart"><template><img src="t.png"></template>', 'image-alt')
        .status,
      'pass'
    );
  });
});

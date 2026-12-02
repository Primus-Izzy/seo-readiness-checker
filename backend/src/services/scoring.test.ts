import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  assembleChecks,
  buildRecommendations,
  overallScore,
  ratingFor,
  scoreByCategory,
  summarize,
} from './scoring.js';
import { CHECK_DEFS } from '../checks/catalog.js';
import type { CheckResult, CheckStatus } from '../types/seo.js';

function result(id: string, status: CheckStatus): CheckResult {
  return { id, status, message: 'test' };
}

describe('catalog integrity', () => {
  test('every definition has a sensible weight and remediation text', () => {
    for (const [id, def] of Object.entries(CHECK_DEFS)) {
      assert.ok(def.weight >= 1 && def.weight <= 5, `${id} has an out of range weight`);
      assert.ok(def.label.length > 0, `${id} has no label`);
      assert.ok(def.fix.length > 20, `${id} has no usable fix text`);
    }
  });

  test('no fix text uses an em dash, per the brand voice rules', () => {
    for (const [id, def] of Object.entries(CHECK_DEFS)) {
      assert.ok(!def.fix.includes('—'), `${id} fix text contains an em dash`);
    }
  });
});

describe('assembleChecks', () => {
  test('merges catalog metadata into each result', () => {
    const [check] = assembleChecks([result('title', 'pass')]);
    assert.equal(check.label, CHECK_DEFS.title.label);
    assert.equal(check.category, 'meta');
    assert.equal(check.weight, 5);
    assert.ok(check.fix.length > 0);
  });
});

describe('overallScore', () => {
  test('weights heavier checks more than light ones', () => {
    // title has weight 5, meta-keywords weight 1
    const titleFails = overallScore(
      assembleChecks([result('title', 'fail'), result('meta-keywords', 'pass')])
    );
    const keywordsFails = overallScore(
      assembleChecks([result('title', 'pass'), result('meta-keywords', 'fail')])
    );
    assert.ok(
      keywordsFails > titleFails,
      `failing a light check (${keywordsFails}) should hurt less than a heavy one (${titleFails})`
    );
  });

  test('warnings count as half credit', () => {
    assert.equal(overallScore(assembleChecks([result('title', 'warning')])), 50);
  });

  test('info checks are excluded from the calculation', () => {
    const withInfo = assembleChecks([result('title', 'pass'), result('hreflang', 'info')]);
    assert.equal(overallScore(withInfo), 100);
  });

  test('an empty set scores zero rather than dividing by zero', () => {
    assert.equal(overallScore([]), 0);
  });
});

describe('ratingFor', () => {
  test('uses the brand score bands', () => {
    assert.equal(ratingFor(100).band, 'good');
    assert.equal(ratingFor(85).band, 'good');
    assert.equal(ratingFor(84).band, 'fair');
    assert.equal(ratingFor(70).band, 'fair');
    assert.equal(ratingFor(69).band, 'needs-work');
    assert.equal(ratingFor(50).band, 'needs-work');
    assert.equal(ratingFor(49).band, 'start-here');
    assert.equal(ratingFor(0).band, 'start-here');
  });
});

describe('scoreByCategory', () => {
  test('reports one entry per category present, with its own score', () => {
    const checks = assembleChecks([
      result('title', 'pass'),
      result('description', 'fail'),
      result('https', 'pass'),
    ]);
    const categories = scoreByCategory(checks);
    const meta = categories.find((c) => c.id === 'meta');
    const technical = categories.find((c) => c.id === 'technical');
    assert.equal(meta?.score, 50);
    assert.equal(meta?.total, 2);
    assert.equal(technical?.score, 100);
    assert.equal(categories.length, 2);
  });

  test('info checks do not inflate the category total', () => {
    const checks = assembleChecks([result('title', 'pass'), result('canonical-self', 'info')]);
    assert.equal(scoreByCategory(checks)[0].total, 1);
  });

  test('a category with nothing to measure scores null, not zero (T21)', () => {
    const checks = assembleChecks([
      result('title', 'pass'),
      result('image-alt', 'info'),
      result('form-labels', 'info'),
      result('table-headers', 'info'),
    ]);
    const accessibility = scoreByCategory(checks).find((c) => c.id === 'accessibility');
    assert.equal(accessibility?.score, null);
    assert.equal(accessibility?.total, 0);
    // The empty category is excluded from the overall score, not counted as a zero.
    assert.equal(overallScore(checks), 100);
  });

  test('a category where everything failed still scores zero', () => {
    const checks = assembleChecks([result('image-alt', 'fail'), result('form-labels', 'fail')]);
    assert.equal(scoreByCategory(checks)[0].score, 0);
  });
});

describe('buildRecommendations', () => {
  test('orders by the points a fix actually recovers', () => {
    const checks = assembleChecks([
      result('meta-keywords', 'warning'), // weight 1, recovers 0.5
      result('title', 'warning'), // weight 5, recovers 2.5
      result('description', 'fail'), // weight 5, recovers 5
      result('favicon', 'fail'), // weight 2, recovers 2
      result('lang', 'pass'),
    ]);
    const ids = buildRecommendations(checks).map((r) => r.id);
    assert.deepEqual(ids, ['description', 'title', 'favicon', 'meta-keywords']);
  });

  test('a warning on a heavy check outranks a failure on a trivial one', () => {
    const checks = assembleChecks([
      result('iframe-title', 'fail'), // weight 1, recovers 1
      result('h1', 'warning'), // weight 5, recovers 2.5
    ]);
    assert.deepEqual(
      buildRecommendations(checks).map((r) => r.id),
      ['h1', 'iframe-title']
    );
  });

  test('passing and informational checks are left out', () => {
    const checks = assembleChecks([result('title', 'pass'), result('hreflang', 'info')]);
    assert.equal(buildRecommendations(checks).length, 0);
  });

  test('impact follows the weight of the check', () => {
    const checks = assembleChecks([result('title', 'fail'), result('favicon', 'fail')]);
    const recs = buildRecommendations(checks);
    assert.equal(recs.find((r) => r.id === 'title')?.impact, 'high');
    assert.equal(recs.find((r) => r.id === 'favicon')?.impact, 'low');
  });
});

describe('summarize', () => {
  test('counts each status', () => {
    const checks = assembleChecks([
      result('title', 'pass'),
      result('description', 'warning'),
      result('h1', 'fail'),
      result('hreflang', 'info'),
    ]);
    assert.deepEqual(summarize(checks), { passed: 1, warnings: 1, failed: 1, info: 1, total: 4 });
  });
});

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { SeoReport } from '../types/seo';
import {
  clearHistory,
  loadDoneFixes,
  loadHistory,
  pageKey,
  previousScoreFor,
  recordScan,
  setDoneFix,
} from './history';

/** The part of localStorage history.ts uses, kept in memory. */
class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage();
});

function report(finalUrl: string, score: number, scannedAt = new Date().toISOString()): SeoReport {
  return {
    url: finalUrl,
    finalUrl,
    scannedAt,
    cached: false,
    score,
    rating: { band: 'fair', label: 'Fair', summary: '' },
    summary: { passed: 40, warnings: 10, failed: 5, info: 4, total: 59 },
    categories: [],
    checks: [],
    recommendations: [],
    details: {
      statusCode: 200,
      redirectChain: [finalUrl],
      loadTimeMs: 100,
      htmlBytes: 1000,
      contentType: 'text/html',
      wordCount: 400,
      headings: { h1: 1, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 },
      images: { total: 0, withAlt: 0, withoutAlt: 0, withDimensions: 0, lazy: 0 },
      links: { internal: 0, external: 0, nofollow: 0, empty: 0 },
      schemaTypes: [],
      blockedAiCrawlers: [],
    },
  };
}

test('pageKey ignores a trailing slash, www and host case, but not the path (T25)', () => {
  assert.equal(pageKey('https://www.Example.com/pricing/'), pageKey('https://example.com/pricing'));
  assert.notEqual(pageKey('https://example.com/pricing'), pageKey('https://example.com/blog'));
});

test('two different pages on one host never compare scores (T25)', () => {
  recordScan(report('https://example.com/pricing', 80));
  assert.equal(previousScoreFor('https://example.com/blog', loadHistory()), null);
});

test('a second scan of the same page reports the earlier score, read before recording', () => {
  // The order App uses. Recording first replaced the row and lost the score,
  // so the "since the last scan" badge could never appear.
  recordScan(report('https://example.com/pricing', 80));
  const previous = previousScoreFor('https://example.com/pricing/', loadHistory());
  recordScan(report('https://example.com/pricing/', 74));
  assert.equal(previous, 80);
  assert.equal(loadHistory()[0].score, 74);
});

test('recording the same page again keeps one row, not copies', () => {
  for (let i = 0; i < 4; i++) recordScan(report('https://example.com/', 70 + i));
  const history = loadHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].score, 73);
});

test('clearing history also forgets the fixes ticked off per page', () => {
  recordScan(report('https://example.com/', 70));
  setDoneFix('https://example.com/', 'title', true);
  assert.deepEqual(loadDoneFixes('https://example.com/'), ['title']);
  clearHistory();
  assert.deepEqual(loadHistory(), []);
  assert.deepEqual(loadDoneFixes('https://example.com/'), []);
});

test('blocked storage degrades to an empty history instead of throwing', () => {
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(loadHistory(), []);
  assert.equal(recordScan(report('https://example.com/', 70)).length, 1);
});

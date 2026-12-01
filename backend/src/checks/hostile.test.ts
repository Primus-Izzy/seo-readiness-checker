import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePage } from '../services/seoScanner.js';
import { blocksAllCrawlers } from './robotsParser.js';

/**
 * Analysis is synchronous, so its cost is time the event loop cannot spend on
 * anyone else, and the 30 second scan budget cannot interrupt it. Each page
 * below targets one code path that used to be quadratic in a count the scanned
 * page controls: cheerio's .find() hands every direct child of its context to
 * domutils removeSubsets, which compares each child against all the others.
 *
 * Measured before the fix on the development machine: the first shape at 2 MB
 * held the event loop for 104 seconds. After it, a 2 MB page of any of these
 * shapes analyses in about two seconds. The bound here is generous so a slow CI
 * runner passes, while the old behaviour misses it by a wide margin.
 */
const TARGET_BYTES = 600 * 1024;
const BOUND_MS = 4000;

function repeatTo(chunk: string): string {
  return chunk.repeat(Math.ceil(TARGET_BYTES / chunk.length));
}

function page(body: string): string {
  return `<!doctype html><html lang="en"><head><title>A hostile but well formed page</title></head><body>${body}</body></html>`;
}

function timeAnalysis(html: string): number {
  const started = performance.now();
  const report = analyzePage({ html, finalUrl: 'https://example.com/page' });
  const elapsed = performance.now() - started;
  assert.equal(report.checks.length, 59);
  return elapsed;
}

const SHAPES: Record<string, string> = {
  'tens of thousands of siblings inside the article': page(
    `<main><article>${repeatTo('<label for="f">Name</label><input id="f" class="i"><span id="s">t</span>\n')}</article></main>`
  ),
  'one H1 with tens of thousands of children': page(`<h1>${repeatTo('<b>x</b>')}</h1>`),
  'one label wrapping tens of thousands of elements': page(
    `<label>${repeatTo('<i>x</i>')}<input></label>`
  ),
  'one table with tens of thousands of row groups': page(
    `<table>${repeatTo('<tbody><tr><td>x</td></tr></tbody>')}</table>`
  ),
  'one link with tens of thousands of children': page(
    `<a href="/x">${repeatTo('<img alt="">')}</a>`
  ),
};

describe('hostile pages stay linear', () => {
  // Warm the parser and the regex engine so the first shape is not charged for it.
  timeAnalysis(page('<p>warm up</p>'));

  for (const [name, html] of Object.entries(SHAPES)) {
    test(`${name} is analysed in under ${BOUND_MS / 1000} seconds`, () => {
      const elapsed = timeAnalysis(html);
      assert.ok(elapsed < BOUND_MS, `took ${Math.round(elapsed)}ms`);
    });
  }

  test('a 500 KB robots.txt naming thousands of agents is read in well under a second', () => {
    let robots = 'User-agent: *\nDisallow: /\n';
    for (let i = 0; robots.length < 500 * 1024; i++) robots += `User-agent: bot${i}\nDisallow: /\n`;
    const started = performance.now();
    assert.equal(blocksAllCrawlers(robots), true);
    const elapsed = performance.now() - started;
    // Quadratic before the fix: four seconds on the development machine.
    assert.ok(elapsed < 1000, `took ${Math.round(elapsed)}ms`);
  });
});

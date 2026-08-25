import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load } from 'cheerio';
import {
  buildContext,
  countWords,
  estimateUnspacedWords,
  hasRelToken,
  linkByRel,
  metaByName,
  metaByProperty,
  styleReservesSpace,
} from './context.js';
import { contentChecks } from './content.js';

const FINAL_URL = 'https://example.com/page';

function ctx(body: string, finalUrl = FINAL_URL) {
  return buildContext({ html: `<!doctype html><html><body>${body}</body></html>`, finalUrl });
}

// A little over 1,000 characters of Chinese prose, repeated from one sentence.
const CHINESE = '搜索引擎优化是一门关于内容结构和技术细节的学问，需要长期投入才能看到效果。'.repeat(30);
const JAPANESE = '検索エンジン最適化は、内容と構造と技術的な細部に関わる長期的な取り組みです。'.repeat(30);
const THAI = 'การทำเอสอีโอคือการปรับปรุงเนื้อหาโครงสร้างและรายละเอียดทางเทคนิคของเว็บไซต์'.repeat(20);

function wordCountStatus(text: string): string {
  const context = ctx(`<p>${text}</p>`);
  const check = contentChecks(context).find((c) => c.id === 'word-count');
  assert.ok(check);
  return check.status;
}

describe('word counting (T15)', () => {
  test('English counts exactly as the old space split did', () => {
    const samples = [
      'only four visible words',
      'A sentence, with punctuation! And a second one.',
      "don't split contractions or state-of-the-art hyphenated terms",
      'Numbers like 3.5 and 1,000 stay single tokens',
    ];
    for (const sample of samples) {
      const collapsed = sample.replace(/\s+/g, ' ').trim();
      assert.equal(countWords(collapsed), collapsed.split(' ').filter(Boolean).length, sample);
    }
  });

  test('a Chinese paragraph passes word-count instead of reporting one word', () => {
    assert.ok(CHINESE.length > 1000, `fixture is ${CHINESE.length} characters`);
    assert.ok(countWords(CHINESE) >= 300, `got ${countWords(CHINESE)} words`);
    assert.equal(wordCountStatus(CHINESE), 'pass');
  });

  test('a Japanese paragraph passes word-count', () => {
    assert.ok(countWords(JAPANESE) >= 300, `got ${countWords(JAPANESE)} words`);
    assert.equal(wordCountStatus(JAPANESE), 'pass');
  });

  test('a Thai paragraph passes word-count', () => {
    assert.ok(countWords(THAI) >= 300, `got ${countWords(THAI)} words`);
    assert.equal(wordCountStatus(THAI), 'pass');
  });

  test('the old space split would have failed all three', () => {
    for (const text of [CHINESE, JAPANESE, THAI]) {
      assert.equal(text.split(' ').filter(Boolean).length, 1);
    }
  });

  test('a genuinely thin English page still fails', () => {
    assert.equal(wordCountStatus('Coming soon.'), 'fail');
    assert.equal(countWords('Coming soon.'), 2);
  });

  test('mixed Chinese and English counts both parts', () => {
    const mixed = 'Google 搜索引擎优化 guide';
    assert.equal(countWords('Google guide'), 2);
    assert.ok(countWords(mixed) > 2, `got ${countWords(mixed)}`);
  });

  test('buildContext reports the segmented count', () => {
    assert.equal(ctx('<p>only four visible words</p>').wordCount, 4);
    assert.ok(ctx(`<p>${CHINESE}</p>`).wordCount >= 300);
  });

  test('the no-Segmenter fallback still clears the thin-content threshold', () => {
    assert.ok(estimateUnspacedWords(CHINESE) >= 300, `got ${estimateUnspacedWords(CHINESE)}`);
    assert.ok(estimateUnspacedWords(THAI) >= 300, `got ${estimateUnspacedWords(THAI)}`);
    assert.equal(estimateUnspacedWords('中'), 1);
  });
});

describe('image dimensions (T16)', () => {
  test('the responsive image rule does not count as reserved space', () => {
    assert.equal(styleReservesSpace('max-width:100%;height:auto'), false);
    assert.equal(ctx('<img src="a.png" style="max-width:100%;height:auto">').images.withDimensions, 0);
  });

  test('an unrelated declaration containing "height" does not count', () => {
    assert.equal(styleReservesSpace('line-height:2'), false);
    assert.equal(styleReservesSpace('min-height:40px;max-width:600px'), false);
    assert.equal(ctx('<img src="a.png" style="line-height:2">').images.withDimensions, 0);
  });

  test('a concrete width and height pair counts', () => {
    assert.equal(styleReservesSpace('width:600px;height:400px'), true);
    assert.equal(styleReservesSpace('WIDTH: 30REM ; HEIGHT: 20rem'), true);
    assert.equal(ctx('<img src="a.png" style="width:600px;height:400px">').images.withDimensions, 1);
  });

  test('one concrete side on its own is not enough', () => {
    assert.equal(styleReservesSpace('width:600px'), false);
    assert.equal(styleReservesSpace('width:600px;height:auto'), false);
    assert.equal(styleReservesSpace('width:100%;height:100%'), false);
  });

  test('aspect-ratio counts, aspect-ratio:auto does not', () => {
    assert.equal(styleReservesSpace('aspect-ratio:16/9'), true);
    assert.equal(styleReservesSpace('aspect-ratio:auto'), false);
  });

  test('width and height attributes still count', () => {
    assert.equal(ctx('<img src="a.png" width="600" height="400">').images.withDimensions, 1);
    assert.equal(ctx('<img src="a.png" width="600">').images.withDimensions, 0);
    assert.equal(ctx('<img src="a.png" width="" height="">').images.withDimensions, 0);
  });

  test('no style attribute at all is not reserved space', () => {
    assert.equal(styleReservesSpace(undefined), false);
    assert.equal(styleReservesSpace(''), false);
  });
});

describe('attribute matching (T12)', () => {
  const $ = load(`<!doctype html><html><head>
    <meta NAME="Description" content="upper name">
    <meta name="ROBOTS" content="noindex">
    <meta property="OG:TITLE" content="upper property">
    <link rel="alternate canonical" href="https://example.com/canonical">
    <link rel="PRELOAD stylesheet" href="/a.css">
  </head><body></body></html>`);

  test('metaByName matches a capitalised name value', () => {
    assert.equal(metaByName($, 'description').first().attr('content'), 'upper name');
    assert.equal(metaByName($, 'robots').first().attr('content'), 'noindex');
    assert.equal($('meta[name="description"]').length, 0, 'plain selector still misses it');
  });

  test('metaByProperty matches a capitalised property value', () => {
    assert.equal(metaByProperty($, 'og:title').first().attr('content'), 'upper property');
    assert.equal($('meta[property="og:title"]').length, 0, 'plain selector still misses it');
  });

  test('a missing tag yields an empty selection', () => {
    assert.equal(metaByName($, 'viewport').length, 0);
    assert.equal(metaByProperty($, 'og:image').length, 0);
  });

  test('rel is treated as a token list, case insensitively', () => {
    assert.equal(linkByRel($, 'canonical').first().attr('href'), 'https://example.com/canonical');
    assert.equal(linkByRel($, 'stylesheet').first().attr('href'), '/a.css');
    assert.equal(linkByRel($, 'icon').length, 0);
    assert.equal(hasRelToken('nofollow sponsored', 'sponsored'), true);
    assert.equal(hasRelToken('nofollow', 'follow'), false);
    assert.equal(hasRelToken(undefined, 'canonical'), false);
  });

  test('JSON-LD is read whatever the case of the type attribute', () => {
    const context = buildContext({
      html: `<html><head><script type="application/LD+JSON">
        {"@context":"https://schema.org","@type":"Article"}
      </script></head><body></body></html>`,
      finalUrl: FINAL_URL,
    });
    assert.deepEqual(context.schema.types, ['Article']);
    assert.equal(context.schema.blockCount, 1);
  });
});

describe('internal host matching (audit item 4)', () => {
  test('the same host and its subdomains are internal', () => {
    const context = ctx(
      '<a href="/local">A local page here</a><a href="https://blog.example.com/post">Read the blog post</a>',
      'https://www.example.com/page',
    );
    assert.equal(context.links.internal, 2);
    assert.equal(context.links.external, 0);
  });

  test('a link up to a public suffix is external, not internal', () => {
    const context = ctx('<a href="https://co.uk/">Registry</a>', 'https://example.co.uk/page');
    assert.equal(context.links.internal, 0);
    assert.equal(context.links.external, 1);
    assert.ok(context.links.externalHosts.has('co.uk'));
  });

  test('a subdomain page linking up to its parent is counted as external', () => {
    const context = ctx('<a href="https://example.com/">Main site</a>', 'https://blog.example.com/post');
    assert.equal(context.links.internal, 0);
    assert.equal(context.links.external, 1);
  });

  test('an unrelated host is still external', () => {
    const context = ctx('<a href="https://elsewhere.test/x">External reference</a>');
    assert.equal(context.links.external, 1);
  });
});

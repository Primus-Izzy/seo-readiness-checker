import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { blockedAiCrawlers, blocksAllCrawlers, isAgentBlocked, parseRobots } from './robotsParser.js';

describe('parseRobots', () => {
  test('groups consecutive user-agent lines into one rule block', () => {
    const parsed = parseRobots('User-agent: A\nUser-agent: B\nDisallow: /private');
    assert.equal(parsed.groups.length, 1);
    assert.deepEqual(parsed.groups[0].agents, ['a', 'b']);
    assert.deepEqual(parsed.groups[0].rules, [{ type: 'disallow', path: '/private' }]);
  });

  test('starts a new group after rules have been seen', () => {
    const parsed = parseRobots('User-agent: A\nDisallow: /a\n\nUser-agent: B\nDisallow: /b');
    assert.equal(parsed.groups.length, 2);
  });

  test('collects sitemap declarations', () => {
    const parsed = parseRobots('Sitemap: https://x.com/sitemap.xml\nUser-agent: *\nAllow: /');
    assert.deepEqual(parsed.sitemaps, ['https://x.com/sitemap.xml']);
  });

  test('ignores comments and blank lines', () => {
    const parsed = parseRobots('# a comment\n\nUser-agent: * # trailing\nDisallow: /x');
    assert.equal(parsed.groups.length, 1);
    assert.deepEqual(parsed.groups[0].rules, [{ type: 'disallow', path: '/x' }]);
  });
});

describe('blocksAllCrawlers', () => {
  test('detects a wildcard site-wide disallow', () => {
    assert.equal(blocksAllCrawlers('User-agent: *\nDisallow: /'), true);
  });

  test('a bot specific disallow does not block everyone', () => {
    assert.equal(blocksAllCrawlers('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /'), false);
  });

  test('an explicit Allow: / in the same group reopens the site', () => {
    assert.equal(blocksAllCrawlers('User-agent: *\nDisallow: /\nAllow: /'), false);
  });

  test('an empty disallow blocks nothing', () => {
    assert.equal(blocksAllCrawlers('User-agent: *\nDisallow:'), false);
  });
});

describe('isAgentBlocked', () => {
  test('an exact agent group wins over the wildcard', () => {
    const parsed = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /');
    assert.equal(isAgentBlocked(parsed, 'GPTBot'), false);
    assert.equal(isAgentBlocked(parsed, 'SomeOtherBot'), true);
  });

  test('agent matching is case insensitive', () => {
    const parsed = parseRobots('User-agent: gptbot\nDisallow: /');
    assert.equal(isAgentBlocked(parsed, 'GPTBot'), true);
  });
});

describe('blockedAiCrawlers', () => {
  test('names each blocked AI crawler', () => {
    const blocked = blockedAiCrawlers('User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /');
    assert.ok(blocked.some((b) => b.includes('GPTBot')));
    assert.ok(blocked.some((b) => b.includes('ClaudeBot')));
    assert.equal(blocked.length, 2);
  });

  test('an open robots.txt blocks nothing', () => {
    assert.deepEqual(blockedAiCrawlers('User-agent: *\nAllow: /'), []);
  });
});

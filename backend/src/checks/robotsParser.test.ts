import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  blockedAiCrawlers,
  blocksAllCrawlers,
  isAgentBlocked,
  isPathBlocked,
  matchedRule,
  matchesPath,
  parseRobots,
} from './robotsParser.js';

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
    assert.equal(
      blocksAllCrawlers('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /'),
      false
    );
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
    const blocked = blockedAiCrawlers(
      'User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /'
    );
    assert.ok(blocked.some((b) => b.includes('GPTBot')));
    assert.ok(blocked.some((b) => b.includes('ClaudeBot')));
    assert.equal(blocked.length, 2);
  });

  test('an open robots.txt blocks nothing', () => {
    assert.deepEqual(blockedAiCrawlers('User-agent: *\nAllow: /'), []);
  });

  test('the current Anthropic, Perplexity, Meta and DuckDuckGo tokens are recognised', () => {
    const text = [
      'User-agent: Claude-User',
      'User-agent: Claude-SearchBot',
      'User-agent: Perplexity-User',
      'User-agent: meta-externalagent',
      'User-agent: DuckAssistBot',
      'Disallow: /',
    ].join('\n');
    const blocked = blockedAiCrawlers(text);
    assert.equal(blocked.length, 5);
    assert.ok(blocked.some((b) => b.includes('Claude-User')));
    assert.ok(blocked.some((b) => b.includes('Perplexity-User')));
    assert.ok(blocked.some((b) => b.includes('DuckAssistBot')));
  });

  test('the retired Claude-Web token is no longer counted', () => {
    assert.deepEqual(blockedAiCrawlers('User-agent: Claude-Web\nDisallow: /'), []);
  });

  test('a path scoped disallow is reported for that path only', () => {
    const text = 'User-agent: GPTBot\nDisallow: /blog/';
    assert.equal(blockedAiCrawlers(text, '/blog/post').length, 1);
    assert.deepEqual(blockedAiCrawlers(text, '/about'), []);
  });
});

describe('matchesPath', () => {
  test('a bare slash matches every path', () => {
    assert.equal(matchesPath('/', '/'), true);
    assert.equal(matchesPath('/', '/anything/at/all'), true);
  });

  test('a directory rule matches inside it and nothing else', () => {
    assert.equal(matchesPath('/blog/', '/blog/post'), true);
    assert.equal(matchesPath('/blog/', '/about'), false);
  });

  test('a star stands for any run of characters', () => {
    assert.equal(matchesPath('/product/*', '/product/1'), true);
    assert.equal(matchesPath('/*.pdf', '/docs/manual.pdf'), true);
    assert.equal(matchesPath('/*.pdf', '/docs/manual.txt'), false);
  });

  test('a trailing dollar anchors the end of the path', () => {
    assert.equal(matchesPath('/page$', '/page'), true);
    assert.equal(matchesPath('/page$', '/page/sub'), false);
    assert.equal(matchesPath('/*$', '/anything'), true);
  });

  test('percent encoding compares equal either way round', () => {
    assert.equal(matchesPath('/caf%C3%A9', '/café'), true);
    assert.equal(matchesPath('/café', '/caf%C3%A9'), true);
  });

  test('an empty rule matches nothing', () => {
    assert.equal(matchesPath('', '/'), false);
  });
});

describe('site wide wildcard forms', () => {
  test('Disallow: /* blocks the whole site', () => {
    assert.equal(blocksAllCrawlers('User-agent: *\nDisallow: /*'), true);
  });

  test('Disallow: * blocks the whole site', () => {
    assert.equal(blocksAllCrawlers('User-agent: *\nDisallow: *'), true);
  });

  test('Disallow: /*$ blocks the whole site', () => {
    assert.equal(blocksAllCrawlers('User-agent: *\nDisallow: /*$'), true);
  });

  test('a named group that re-opens the site means not everyone is blocked', () => {
    const text = 'User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /';
    assert.equal(blocksAllCrawlers(text), false);
    assert.equal(isAgentBlocked(parseRobots(text), 'Googlebot'), false);
  });
});

describe('group merging and precedence', () => {
  test('two groups naming the same agent are merged', () => {
    // Rules from both groups apply. /admin comes only from the second group,
    // so seeing it enforced proves the merge happened.
    const parsed = parseRobots('User-agent: *\nDisallow: /tmp\n\nUser-agent: *\nDisallow: /admin');
    assert.equal(isPathBlocked(parsed, 'anybot', '/admin/users'), true);
    assert.equal(isPathBlocked(parsed, 'anybot', '/tmp/x'), true);
    assert.equal(isPathBlocked(parsed, 'anybot', '/public'), false);
  });

  test('an equally specific Allow beats a Disallow, per RFC 9309', () => {
    const parsed = parseRobots('User-agent: *\nAllow: /\n\nUser-agent: *\nDisallow: /');
    assert.equal(isAgentBlocked(parsed, 'anybot'), false);
  });

  test('the longest matching rule wins', () => {
    const parsed = parseRobots('User-agent: *\nDisallow: /\nAllow: /public');
    assert.equal(isPathBlocked(parsed, 'anybot', '/public/report'), false);
    assert.equal(isPathBlocked(parsed, 'anybot', '/private/report'), true);
  });

  test('Allow wins a tie of equal length', () => {
    const parsed = parseRobots('User-agent: *\nDisallow: /docs\nAllow: /docs');
    assert.equal(isPathBlocked(parsed, 'anybot', '/docs/x'), false);
  });

  test('the matched rule is reported so the check can quote it', () => {
    const parsed = parseRobots('User-agent: *\nDisallow: /admin/');
    assert.deepEqual(matchedRule(parsed, 'anybot', '/admin/users'), {
      type: 'disallow',
      path: '/admin/',
    });
    assert.equal(matchedRule(parsed, 'anybot', '/'), undefined);
  });

  test('an agent with no group and no wildcard is not blocked', () => {
    const parsed = parseRobots('User-agent: GPTBot\nDisallow: /');
    assert.equal(isPathBlocked(parsed, 'Googlebot', '/'), false);
  });
});

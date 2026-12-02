import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPublicHost,
  normalizeUrl,
  outcomeForStatus,
  setHostResolverForTests,
  UnsafeUrlError,
} from './urlGuard.js';

const PRIVATE_LITERAL = {
  name: 'UnsafeUrlError',
  message: 'Scanning private or reserved IP addresses is not allowed',
};

describe('normalizeUrl', () => {
  test('adds https:// to bare domains', () => {
    assert.equal(normalizeUrl('example.com').href, 'https://example.com/');
  });

  test('keeps explicit http', () => {
    assert.equal(normalizeUrl('http://example.com/page?q=1').href, 'http://example.com/page?q=1');
  });

  test('accepts explicit standard ports, paths, and query strings', () => {
    assert.equal(
      normalizeUrl('https://example.com:443/a_b/c?x=1&y=2').href,
      'https://example.com/a_b/c?x=1&y=2'
    );
    assert.equal(normalizeUrl('http://example.com:80/a?x=1').href, 'http://example.com/a?x=1');
  });

  test('refuses non-standard ports, which would make the scanner a port prober', () => {
    assert.throws(() => normalizeUrl('https://example.com:8443/'), UnsafeUrlError);
    assert.throws(() => normalizeUrl('http://example.com:6379/'), UnsafeUrlError);
  });

  test('rejects non-http protocols', () => {
    assert.throws(() => normalizeUrl('ftp://example.com'), UnsafeUrlError);
    assert.throws(() => normalizeUrl('file:///etc/passwd'), UnsafeUrlError);
  });

  test('rejects embedded credentials', () => {
    assert.throws(() => normalizeUrl('https://user:pass@example.com'), UnsafeUrlError);
  });

  test('rejects localhost and non-dotted hostnames', () => {
    assert.throws(() => normalizeUrl('localhost'), UnsafeUrlError);
    assert.throws(() => normalizeUrl('http://intranet'), UnsafeUrlError);
    assert.throws(() => normalizeUrl('http://printer.local'), UnsafeUrlError);
  });

  test('rejects garbage', () => {
    assert.throws(() => normalizeUrl('not a url'), UnsafeUrlError);
    assert.throws(() => normalizeUrl(''), UnsafeUrlError);
  });
});

describe('assertPublicHost (SSRF guard)', () => {
  test('rejects loopback IP literals', async () => {
    await assert.rejects(assertPublicHost(new URL('http://127.0.0.1/')), UnsafeUrlError);
    await assert.rejects(assertPublicHost(new URL('http://[::1]/')), UnsafeUrlError);
  });

  test('rejects private ranges', async () => {
    await assert.rejects(assertPublicHost(new URL('http://10.0.0.5/')), UnsafeUrlError);
    await assert.rejects(assertPublicHost(new URL('http://172.16.0.1/')), UnsafeUrlError);
    await assert.rejects(assertPublicHost(new URL('http://192.168.1.1/')), UnsafeUrlError);
  });

  test('rejects the cloud metadata endpoint', async () => {
    await assert.rejects(assertPublicHost(new URL('http://169.254.169.254/')), UnsafeUrlError);
  });

  test('rejects IPv4-mapped IPv6 addresses hiding private IPs', async () => {
    await assert.rejects(assertPublicHost(new URL('http://[::ffff:10.0.0.1]/')), UnsafeUrlError);
  });

  test('allows public IP literals', async () => {
    await assert.doesNotReject(assertPublicHost(new URL('http://8.8.8.8/')));
  });
});

describe('refusals name the right reason (T2)', () => {
  afterEach(() => setHostResolverForTests(null));

  // Asserting the message, not just the class, is what proves the IPv6 literal
  // branch runs: with the brackets left on, the same URLs were refused for
  // failing DNS, which is the right outcome for the wrong reason.
  const literals: Array<[string, string]> = [
    ['http://[::1]/', 'loopback'],
    ['http://[64:ff9b::a9fe:a9fe]/', 'NAT64 wrapping the metadata address'],
    ['http://[2002:a9fe:a9fe::]/', '6to4 wrapping the metadata address'],
    ['http://[fec0::1]/', 'site-local'],
    ['http://[fd00::1]/', 'unique local'],
    ['http://[::ffff:169.254.169.254]/', 'IPv4-mapped metadata address'],
  ];
  for (const [url, label] of literals) {
    test(`${label} (${url}) is refused as a private literal`, async () => {
      setHostResolverForTests(async () => {
        throw new Error('a literal must never reach DNS');
      });
      await assert.rejects(assertPublicHost(new URL(url)), PRIVATE_LITERAL);
      assert.throws(() => normalizeUrl(url), PRIVATE_LITERAL);
    });
  }

  test('a public IPv6 literal is accepted without any DNS lookup', async () => {
    setHostResolverForTests(async () => {
      throw new Error('a literal must never reach DNS');
    });
    assert.deepEqual(await assertPublicHost(new URL('http://[2001:4860:4860::8888]/')), {
      address: '2001:4860:4860::8888',
      family: 6,
    });
  });

  test('a non-standard port is refused by name', () => {
    assert.throws(() => normalizeUrl('http://example.com:9200/'), {
      name: 'UnsafeUrlError',
      message: 'Only ports 80 and 443 can be scanned',
    });
  });

  test('a file URL is refused for its scheme, not as a bad hostname', () => {
    assert.throws(() => normalizeUrl('file:///etc/passwd'), {
      name: 'UnsafeUrlError',
      message: 'Only http and https URLs are supported',
    });
  });

  test('a resolver that never answers is abandoned after about three seconds', async (t) => {
    setHostResolverForTests(() => new Promise(() => undefined));
    // The guard's deadline timer is unref'd so it never holds a shutting down
    // server open; a running server keeps the loop alive, and this does here.
    const keepAlive = setTimeout(() => undefined, 10_000);
    t.after(() => clearTimeout(keepAlive));
    const started = Date.now();
    await assert.rejects(assertPublicHost(new URL('http://hangs.example/')), {
      name: 'UnsafeUrlError',
      message: 'Timed out resolving hostname: hangs.example',
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 2500 && elapsed < 6000, `gave up after ${elapsed}ms`);
  });
});

describe('probe outcomes (T11)', () => {
  test('only 404 and 410 mean the file is absent', () => {
    assert.equal(outcomeForStatus(404), 'absent');
    assert.equal(outcomeForStatus(410), 'absent');
  });

  test('a rate limit, a server error or an odd status means the answer is unknown', () => {
    for (const status of [401, 403, 429, 500, 502, 503, 504]) {
      assert.equal(outcomeForStatus(status), 'unavailable', `status ${status}`);
    }
  });
});

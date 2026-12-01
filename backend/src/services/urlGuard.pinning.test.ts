import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { LookupAddress } from 'node:dns';
import {
  assertPublicHost,
  pinnedLookup,
  setHostResolverForTests,
  tlsServername,
  UnsafeUrlError,
} from './urlGuard.js';

/**
 * Regression tests for the DNS rebinding hole.
 *
 * The original guard resolved the hostname, decided it was public, and then
 * called fetch(), which resolved the same name a second time. An attacker
 * controlling DNS answers the check with a public address and the connection
 * with an internal one, and the scanner fetches an internal page and hands it
 * back to an anonymous caller.
 *
 * The fix resolves once and connects only to the address that was vetted, so
 * the property under test is: whatever DNS says later cannot change where the
 * connection goes.
 */

/** A resolver that answers differently each time, which is what rebinding is. */
function alternatingResolver(...answers: string[][]) {
  let call = 0;
  const calls: string[] = [];
  const resolver = async (hostname: string): Promise<LookupAddress[]> => {
    calls.push(hostname);
    const answer = answers[Math.min(call, answers.length - 1)];
    call++;
    return answer.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return { resolver, calls: () => calls, callCount: () => call };
}

afterEach(() => {
  setHostResolverForTests(null);
});

describe('DNS rebinding', () => {
  test('the connection uses the vetted address, not a later DNS answer', async () => {
    // First answer is public and passes the guard. Second answer is the
    // attacker's internal address, which is what an unpinned fetch would use.
    const dns = alternatingResolver(['203.0.113.9'], ['169.254.169.254']);
    setHostResolverForTests(dns.resolver);

    const vetted = await assertPublicHost(new URL('http://rebind.example/'));
    assert.equal(vetted.address, '203.0.113.9');

    // The lookup handed to the connection ignores the hostname entirely, so the
    // second, hostile answer is never consulted.
    const lookup = pinnedLookup(vetted);
    const seen: { address: string | LookupAddress[]; family?: number }[] = [];
    lookup('rebind.example', {}, (error, address, family) => {
      assert.equal(error, null);
      seen.push({ address, family });
    });

    assert.deepEqual(seen, [{ address: '203.0.113.9', family: 4 }]);
    assert.equal(dns.callCount(), 1, 'the hostname must be resolved exactly once');
  });

  test('the pinned lookup answers the all:true form Node actually asks for', async () => {
    // Node turns on autoSelectFamily by default, which calls a custom lookup with
    // { all: true } and expects an array. Answering with the single-address form
    // there fails the connection with ERR_INVALID_IP_ADDRESS, which surfaces as a
    // bare "fetch failed" and breaks every real scan while unit tests still pass.
    const lookup = pinnedLookup({ address: '203.0.113.9', family: 4 });

    const asList: unknown[] = [];
    lookup('anything.example', { all: true }, (error, addressOrList) => {
      assert.equal(error, null);
      asList.push(addressOrList);
    });
    assert.deepEqual(asList, [[{ address: '203.0.113.9', family: 4 }]]);

    const asSingle: unknown[] = [];
    lookup('anything.example', { all: false }, (error, addressOrList, family) => {
      assert.equal(error, null);
      asSingle.push([addressOrList, family]);
    });
    assert.deepEqual(asSingle, [['203.0.113.9', 4]]);

    // A caller that passes no options at all still gets the single form.
    const noOptions: unknown[] = [];
    lookup('anything.example', undefined, (_error, addressOrList, family) => {
      noOptions.push([addressOrList, family]);
    });
    assert.deepEqual(noOptions, [['203.0.113.9', 4]]);
  });

  test('a hostname that resolves to any private address is refused outright', async () => {
    // Split-horizon DNS returning one public and one internal address must not
    // be waved through because the first entry happened to be public.
    const dns = alternatingResolver(['203.0.113.9', '10.0.0.5']);
    setHostResolverForTests(dns.resolver);

    await assert.rejects(assertPublicHost(new URL('http://split.example/')), UnsafeUrlError);
  });

  test('the metadata address is refused however DNS dresses it up', async () => {
    setHostResolverForTests(async () => [{ address: '169.254.169.254', family: 4 }]);
    await assert.rejects(assertPublicHost(new URL('http://metadata.example/')), UnsafeUrlError);
  });

  test('an IPv4-mapped IPv6 answer cannot smuggle a private address through', async () => {
    setHostResolverForTests(async () => [{ address: '::ffff:10.0.0.5', family: 6 }]);
    await assert.rejects(assertPublicHost(new URL('http://mapped.example/')), UnsafeUrlError);
  });

  test('an empty DNS answer is refused rather than treated as public', async () => {
    setHostResolverForTests(async () => []);
    await assert.rejects(assertPublicHost(new URL('http://empty.example/')), UnsafeUrlError);
  });

  test('a resolver failure is refused rather than treated as public', async () => {
    setHostResolverForTests(async () => {
      throw new Error('ENOTFOUND');
    });
    await assert.rejects(assertPublicHost(new URL('http://broken.example/')), UnsafeUrlError);
  });

  test('an IP literal is vetted without any DNS at all', async () => {
    const dns = alternatingResolver(['10.0.0.5']);
    setHostResolverForTests(dns.resolver);

    const vetted = await assertPublicHost(new URL('http://8.8.8.8/'));
    assert.deepEqual(vetted, { address: '8.8.8.8', family: 4 });
    assert.equal(dns.callCount(), 0, 'a literal address needs no resolution');
  });

  test('an IPv6 answer keeps its family so the socket does not fall back to IPv4', async () => {
    setHostResolverForTests(async () => [{ address: '2606:4700:4700::1111', family: 6 }]);
    const vetted = await assertPublicHost(new URL('http://v6.example/'));
    assert.equal(vetted.family, 6);

    const seen: (number | undefined)[] = [];
    pinnedLookup(vetted)('v6.example', {}, (_error, _address, family) => seen.push(family));
    assert.deepEqual(seen, [6]);
  });
});

describe('TLS identity', () => {
  test('the certificate is verified against the hostname, never the pinned address', () => {
    assert.equal(tlsServername(new URL('https://example.com/page')), 'example.com');
  });

  test('plain http sends no servername', () => {
    assert.equal(tlsServername(new URL('http://example.com/')), undefined);
  });

  test('an IP literal sends no SNI, which is what a browser does', () => {
    assert.equal(tlsServername(new URL('https://8.8.8.8/')), undefined);
  });
});

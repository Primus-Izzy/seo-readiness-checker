import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl, assertPublicHost, UnsafeUrlError } from './urlGuard.js';

describe('normalizeUrl', () => {
  test('adds https:// to bare domains', () => {
    assert.equal(normalizeUrl('example.com').href, 'https://example.com/');
  });

  test('keeps explicit http', () => {
    assert.equal(normalizeUrl('http://example.com/page?q=1').href, 'http://example.com/page?q=1');
  });

  test('accepts explicit standard ports, paths, and query strings', () => {
    assert.equal(normalizeUrl('https://example.com:443/a_b/c?x=1&y=2').href, 'https://example.com/a_b/c?x=1&y=2');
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

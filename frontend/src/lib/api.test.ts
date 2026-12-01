import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, analyzeHtml, scanUrl } from './api';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Replace fetch with one answer, and record what was sent. */
function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  }) as typeof fetch;
  return sent;
}

async function failureOf(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ApiError, `expected an ApiError, got ${String(error)}`);
    return error;
  }
  assert.fail('expected the request to fail');
}

test('an ordinary scan asks for the cached result, a re-scan does not (T22)', async () => {
  const sent = answer(200, { success: true, data: { score: 1 } });
  await scanUrl('example.com');
  await scanUrl('example.com', { noCache: true });
  assert.deepEqual(
    sent.map((request) => request.body),
    [
      { url: 'example.com', noCache: false },
      { url: 'example.com', noCache: true },
    ]
  );
  assert.equal(sent[0].url, '/api/scan');
});

test('pasted HTML goes to /api/analyze with its URL', async () => {
  const sent = answer(200, { success: true, data: { score: 1 } });
  await analyzeHtml('http://localhost:3000/', '<html></html>');
  assert.equal(sent[0].url, '/api/analyze');
  assert.deepEqual(sent[0].body, { url: 'http://localhost:3000/', html: '<html></html>' });
});

test('each server answer maps to one failure class with its own wording', async () => {
  const cases: Array<[number, string, string, Record<string, string>?]> = [
    [429, 'Scan limit reached.', 'rate-limit', { 'retry-after': '120' }],
    [503, 'The scanner is busy. Try again in a few seconds.', 'busy', { 'retry-after': '10' }],
    [400, 'Only ports 80 and 443 can be scanned', 'refused'],
    [400, 'Scanning private or reserved IP addresses is not allowed', 'refused'],
    [400, 'Could not resolve hostname: nope.example', 'unresolvable'],
    [400, 'Only http and https URLs are supported', 'invalid-url'],
    [502, 'Failed to fetch page: HTTP 404 Not Found', 'upstream'],
    [504, 'The site took too long to respond', 'timeout'],
    [413, 'HTML is larger than 2 MB', 'too-large'],
    [500, 'The scan failed unexpectedly', 'server'],
  ];
  for (const [status, error, kind, headers] of cases) {
    answer(status, { success: false, error }, headers);
    const failure = await failureOf(scanUrl('example.com'));
    assert.equal(failure.kind, kind, `${status} ${error}`);
    assert.notEqual(failure.message, error, 'the sentence shown is ours, not the server text');
  }
});

test('Retry-After is carried so the wait can be counted down', async () => {
  answer(429, { success: false, error: 'Scan limit reached.' }, { 'retry-after': '120' });
  assert.equal((await failureOf(scanUrl('example.com'))).retryAfterSeconds, 120);
  answer(503, { success: false, error: 'busy' }, { 'retry-after': '10' });
  assert.equal((await failureOf(scanUrl('example.com'))).retryAfterSeconds, 10);
});

test('a request that never reaches the server is reported as offline', async () => {
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  assert.equal((await failureOf(scanUrl('example.com'))).kind, 'offline');
});

test('a cancelled scan is reported as cancelled, not as a failure', async () => {
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError'))
      );
    })) as typeof fetch;
  const controller = new AbortController();
  const pending = scanUrl('example.com', { signal: controller.signal });
  controller.abort();
  assert.equal((await failureOf(pending)).kind, 'cancelled');
});

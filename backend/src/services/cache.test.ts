import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Semaphore, TtlCache } from './cache.js';

describe('TtlCache', () => {
  test('returns stored values before they expire', () => {
    const cache = new TtlCache<string>(1000, 10);
    cache.set('a', 'value');
    assert.equal(cache.get('a'), 'value');
  });

  test('drops values once the ttl has passed', async () => {
    const cache = new TtlCache<string>(10, 10);
    cache.set('a', 'value');
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(cache.get('a'), undefined);
    assert.equal(cache.size, 0);
  });

  test('evicts the least recently used entry when full', () => {
    const cache = new TtlCache<number>(10_000, 2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a'); // 'a' becomes the most recently used
    cache.set('c', 3);
    assert.equal(cache.get('b'), undefined, 'b was least recently used and should be evicted');
    assert.equal(cache.get('a'), 1);
    assert.equal(cache.get('c'), 3);
  });

  test('clear empties the cache', () => {
    const cache = new TtlCache<number>(1000, 5);
    cache.set('a', 1);
    cache.clear();
    assert.equal(cache.size, 0);
  });
});

describe('Semaphore', () => {
  test('never runs more than the limit at once', async () => {
    const gate = new Semaphore(2);
    let active = 0;
    let peak = 0;

    await Promise.all(
      Array.from({ length: 8 }, () =>
        gate.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 5));
          active--;
        })
      )
    );

    assert.ok(peak <= 2, `peak concurrency was ${peak}`);
    assert.equal(active, 0);
  });

  test('a failing task still releases its slot', async () => {
    const gate = new Semaphore(1);
    await assert.rejects(gate.run(async () => { throw new Error('boom'); }));
    assert.equal(await gate.run(async () => 'ok'), 'ok');
  });
});

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Semaphore, ServerBusyError, TtlCache } from './cache.js';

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
    await assert.rejects(
      gate.run(async () => {
        throw new Error('boom');
      })
    );
    assert.equal(await gate.run(async () => 'ok'), 'ok');
  });
});

describe('TtlCache byte budget', () => {
  test('evicts least recently used entries on bytes alone, well under the entry cap', () => {
    const cache = new TtlCache<string>(10_000, 100, 250);
    cache.set('a', 'x'.repeat(100));
    cache.set('b', 'y'.repeat(100));
    assert.equal(cache.size, 2);
    cache.set('c', 'z'.repeat(100)); // 3 x ~102 bytes is over the 250 byte budget
    assert.equal(cache.get('a'), undefined, 'the oldest entry should make room');
    assert.equal(cache.size, 2);
    assert.ok(cache.byteSize <= 250, `holding ${cache.byteSize} bytes`);
  });

  test('a single value larger than the whole budget is not stored and evicts nothing', () => {
    const cache = new TtlCache<string>(10_000, 100, 250);
    cache.set('small', 'ok');
    cache.set('huge', 'h'.repeat(1000));
    assert.equal(cache.get('huge'), undefined);
    assert.equal(cache.get('small'), 'ok');
  });

  test('replacing a key releases the bytes of the old value', () => {
    const cache = new TtlCache<string>(10_000, 100, 10_000);
    cache.set('a', 'x'.repeat(500));
    cache.set('a', 'y');
    assert.ok(cache.byteSize < 10, `still counting ${cache.byteSize} bytes`);
  });
});

describe('Semaphore hand-off and limits', () => {
  test('a caller arriving in the same microtask turn as a release waits its turn', async () => {
    // The old release freed the slot and then resolved the waiter on the
    // microtask queue. A caller whose microtask ran in between saw a free slot,
    // so two tasks ran under a limit of one.
    const gate = new Semaphore(1);
    let running = 0;
    let peak = 0;
    const enter = () => {
      running++;
      peak = Math.max(peak, running);
    };
    const brief = async () => {
      enter();
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
    };

    let releaseFirst: (() => void) | undefined;
    const first = gate.run(() => {
      enter();
      return new Promise<void>((resolve) => {
        releaseFirst = () => {
          running--;
          resolve();
        };
      });
    });
    const second = gate.run(brief);
    while (!releaseFirst) await new Promise((resolve) => setImmediate(resolve));

    let third: Promise<void> | undefined;
    releaseFirst();
    // Queued right behind the release, ahead of the waiter's own resumption.
    queueMicrotask(() => {
      third = gate.run(brief);
    });
    await Promise.all([first, second]);
    await third;
    assert.equal(peak, 1);
    assert.equal(gate.inFlight, 0);
  });

  test('past maxQueue a caller is turned away at once with ServerBusyError', async () => {
    const gate = new Semaphore(1, { maxQueue: 1 });
    let release!: () => void;
    const holding = gate.run(() => new Promise<void>((resolve) => (release = resolve)));
    const queued = gate.run(async () => 'queued');
    await assert.rejects(
      gate.run(async () => 'turned away'),
      ServerBusyError
    );
    assert.equal(gate.waiting, 1);
    release();
    assert.equal(await queued, 'queued');
    await holding;
  });

  test('a caller that waits longer than maxWaitMs gets ServerBusyError and leaks no slot', async () => {
    const gate = new Semaphore(1, { maxWaitMs: 30 });
    let release!: () => void;
    const holding = gate.run(() => new Promise<void>((resolve) => (release = resolve)));
    const started = Date.now();
    await assert.rejects(
      gate.run(async () => 'too late'),
      ServerBusyError
    );
    assert.ok(Date.now() - started < 1000);
    assert.equal(gate.waiting, 0, 'the timed out waiter must leave the queue');
    release();
    await holding;
    assert.equal(gate.inFlight, 0);
    assert.equal(await gate.run(async () => 'next'), 'next');
  });
});

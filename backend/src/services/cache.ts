interface Entry<T> {
  value: T;
  expiresAt: number;
  bytes: number;
}

/**
 * Small in-memory cache with a time to live, an entry cap, and a byte budget.
 * It keeps repeat scans of the same URL cheap and avoids hammering the sites we
 * analyze. The byte budget matters because report size is influenced by the
 * scanned page: without it, a few large pages can park hundreds of megabytes
 * here for the whole TTL.
 */
export class TtlCache<T> {
  private store = new Map<string, Entry<T>>();
  private bytes = 0;

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
    private readonly maxBytes = Number.POSITIVE_INFINITY
  ) {}

  /** Rough retained size. JSON length tracks the real cost closely enough to budget by. */
  private static sizeOf(value: unknown): number {
    try {
      return JSON.stringify(value)?.length ?? 0;
    } catch {
      return 0;
    }
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.remove(key);
      return undefined;
    }
    // Refresh recency so the eviction order stays least-recently-used.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.remove(key);

    const bytes = TtlCache.sizeOf(value);
    // One oversized value must not evict everything else to make room for itself.
    if (bytes > this.maxBytes) return;

    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs, bytes });
    this.bytes += bytes;

    while (this.store.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.store.keys().next();
      if (oldest.done) break;
      this.remove(oldest.value);
    }
  }

  private remove(key: string): void {
    const entry = this.store.get(key);
    if (!entry) return;
    this.bytes -= entry.bytes;
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.bytes = 0;
  }

  get size(): number {
    return this.store.size;
  }

  /** Total tracked size of everything held, for tests and diagnostics. */
  get byteSize(): number {
    return this.bytes;
  }
}

/** Thrown when no slot frees up in time, or too many callers are already waiting. */
export class ServerBusyError extends Error {
  constructor(message = 'The scanner is busy. Try again in a few seconds.') {
    super(message);
    this.name = 'ServerBusyError';
  }
}

export interface SemaphoreOptions {
  /** Callers allowed to wait at once. The next one is turned away immediately. */
  maxQueue?: number;
  /** How long a caller may wait for a slot before it is turned away. */
  maxWaitMs?: number;
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

/**
 * Limits how many tasks run at once so one busy moment cannot exhaust the host.
 *
 * The slot is taken before the caller yields. An earlier version decremented a
 * counter and then resolved a waiter on the microtask queue, which let a fresh
 * caller slip in during that window and pushed concurrency past the limit.
 *
 * The queue is bounded in length and in waiting time. Unbounded, one batch
 * filled every slot and everybody else sat on an open socket behind it with no
 * answer at all; now they get a prompt ServerBusyError instead.
 */
export class Semaphore {
  private active = 0;
  private queue: Waiter[] = [];

  constructor(
    private readonly limit: number,
    private readonly options: SemaphoreOptions = {}
  ) {}

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve();
    }
    const { maxQueue = Number.POSITIVE_INFINITY, maxWaitMs } = this.options;
    if (this.queue.length >= maxQueue) return Promise.reject(new ServerBusyError());

    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject };
      if (maxWaitMs !== undefined) {
        // Not unref'd: the timer is always cleared or fired, and an unref'd one
        // would let the process exit while a caller is still owed an answer.
        waiter.timer = setTimeout(() => {
          const index = this.queue.indexOf(waiter);
          if (index !== -1) this.queue.splice(index, 1);
          reject(new ServerBusyError());
        }, maxWaitMs);
      }
      // The releasing task hands its slot straight to this waiter without ever
      // freeing it, so the count is already correct when resolve() runs.
      this.queue.push(waiter);
    });
  }

  private release(): void {
    const next = this.queue.shift();
    // Hand the slot straight to the next waiter rather than freeing and
    // re-taking it, which is what allowed the limit to be exceeded.
    if (next) {
      clearTimeout(next.timer);
      next.resolve();
    } else {
      this.active--;
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  /** Tasks currently holding a slot, for tests. */
  get inFlight(): number {
    return this.active;
  }

  /** Callers waiting for a slot, for tests. */
  get waiting(): number {
    return this.queue.length;
  }
}

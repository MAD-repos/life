import { serialize } from "node:v8";

// Bounded LRU caches and a read redone at most every `ms`.

const RETAINED_BYTES_MAX = 64 * 1024 * 1024;
/** One accounting policy for nested values, Maps, Sets, buffers and cycles. Opaque values have nominal weight and remain strong under the entry bound. */
const retainedBytesOf = (value: unknown) => {
  try {
    return serialize(value).byteLength;
  } catch {
    return 64;
  }
};

interface CacheEntry<V> {
  value: V;
  weight: number;
}

/** Entry-bounded strong values; serialized or explicitly weighted values also share the byte budget. */
export class BoundedCache<K, V> {
  private readonly entries = new Map<K, CacheEntry<V>>();
  private retained = 0;
  readonly max: number;
  readonly maxWeight = RETAINED_BYTES_MAX;
  private readonly onEvict?: (value: V, key: K) => void;
  constructor(max: number, onEvict?: (value: V, key: K) => void) {
    this.max = max;
    this.onEvict = onEvict;
    if (!(Number.isFinite(max) && max > 0)) {
      throw new Error("cache bounds must be positive");
    }
  }
  get size() {
    return this.entries.size;
  }
  get weight() {
    return this.retained;
  }
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: K, value: V, weight?: number) {
    const old = this.entries.get(key);
    const keyWeight = retainedBytesOf(key);
    const bytes = weight ?? retainedBytesOf(value);
    const entry: CacheEntry<V> = { value, weight: keyWeight + bytes };
    const same = old && old.value === value;
    if (same) {
      this.retained -= old.weight;
      this.entries.delete(key);
    } else {
      this.delete(key);
    }
    if (entry.weight > this.maxWeight || !(entry.weight >= 0)) {
      if (same) {
        this.onEvict?.(value, key);
      }
      return;
    }
    this.entries.set(key, entry);
    this.retained += entry.weight;
    while (this.entries.size > this.max || this.retained > this.maxWeight) {
      this.delete(this.entries.keys().next().value as K);
    }
  }

  delete(key: K) {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    this.entries.delete(key);
    this.retained -= entry.weight;
    this.onEvict?.(entry.value, key);
    return true;
  }
  keys() {
    return this.entries.keys();
  }
}

const MAX_CACHED_KEYS = 256;

const memo = new BoundedCache<
  string,
  {
    at: number;
    revision?: string;
    settled?: { value: unknown };
    value: Promise<unknown>;
  }
>(MAX_CACHED_KEYS);

const pendingBackground = new BoundedCache<string, boolean>(MAX_CACHED_KEYS);

/** The read's value, redone at most every `ms` (the status stream asks every few seconds, the push every minute). */
export function cached<T>(
  key: string,
  ms: number,
  read: () => Promise<T> | T,
  revision?: string,
  retryNullAfter = ms
) {
  const now = performance.now();
  const hit = memo.get(key);
  if (hit && hit.revision === revision && now - hit.at < ms) {
    return hit.value as Promise<T>;
  }
  const value: Promise<T> = Promise.resolve().then(async () => {
    const resolved = await read();
    entry.settled = { value: resolved };
    if (
      (resolved === null || resolved === undefined) &&
      retryNullAfter !== ms
    ) {
      entry.at = now - ms + retryNullAfter;
    }
    return resolved;
  });
  const entry: {
    at: number;
    revision?: string;
    settled?: { value: unknown };
    value: Promise<unknown>;
  } = { at: now, revision, value };
  memo.set(key, entry);
  return value;
}

/** Options for `cachedNonBlockingState`. */
export interface NonBlockingCacheOptions<T> {
  readonly fallback: T;
  readonly key: string;
  readonly ms: number;
  readonly read: () => Promise<T> | T;
  readonly retryNullAfter?: number;
  readonly schedule?: (fn: () => Promise<void>) => void;
}

const safeRead = async <T>(
  read: () => Promise<T> | T,
  fallback: T
): Promise<T> => {
  try {
    return await read();
  } catch {
    return fallback;
  }
};

const settledValueOf = <T>(settled: { value: unknown }): T =>
  settled.value as T;

const settledTyped = <T>(
  settled: { value: unknown } | undefined,
  fallback: T
): T => (settled ? settledValueOf<T>(settled) : fallback);

const deferRefresh = (fn: () => Promise<void>): void => {
  const timer = setTimeout(fn, 0);
  timer.unref?.();
};

/**
 * Returns the settled cached value and whether a settled entry exists (`isSettled`); on a miss or expiry, schedules a
 * background refresh off the current request turn and returns the last settled value (or `fallback`) without blocking.
 */
export const cachedNonBlockingState = <T>(
  o: NonBlockingCacheOptions<T>
): { isSettled: boolean; value: T } => {
  const now = performance.now();
  const hit = memo.get(o.key);
  if (hit?.settled && now - hit.at < o.ms) {
    return { isSettled: true, value: settledTyped(hit.settled, o.fallback) };
  }
  if (pendingBackground.get(o.key) !== true) {
    pendingBackground.set(o.key, true);
    const schedule = o.schedule ?? deferRefresh;
    schedule(async (): Promise<void> => {
      pendingBackground.delete(o.key);
      await cached(
        o.key,
        o.ms,
        () => safeRead(o.read, o.fallback),
        undefined,
        o.retryNullAfter ?? o.ms
      );
    });
  }
  return {
    isSettled: Boolean(hit?.settled),
    value: settledTyped(hit?.settled, o.fallback),
  };
};

/** Drops one cached key so the next reader fetches fresh state immediately. */
export function forgetCached(key: string): void {
  pendingBackground.delete(key);
  memo.delete(key);
}

/**
 * Stale-while-revalidate `cached`: awaits on a cold miss (or `revision` change), returns fresh hits as-is, and on
 * TTL expiry returns the last settled value immediately while scheduling one background refresh (keeping the settled
 * value untouched if the refresh fails).
 */
export const cachedStale = <T>(
  key: string,
  ms: number,
  read: () => Promise<T> | T,
  revision?: string,
  retryNullAfter = ms
): Promise<T> => {
  const now = performance.now();
  const hit = memo.get(key);
  if (hit !== undefined && hit.revision === revision) {
    if (now - hit.at < ms) {
      return cached(key, ms, read, revision, retryNullAfter);
    }
    if (hit.settled !== undefined) {
      if (pendingBackground.get(key) !== true) {
        pendingBackground.set(key, true);
        deferRefresh(async (): Promise<void> => {
          pendingBackground.delete(key);
          try {
            const startedAt = performance.now();
            const resolved = await read();
            const at =
              (resolved === null || resolved === undefined) &&
              retryNullAfter !== ms
                ? startedAt - ms + retryNullAfter
                : startedAt;
            memo.set(key, {
              at,
              revision,
              settled: { value: resolved },
              value: Promise.resolve(resolved),
            });
          } catch {
            // Keep the last settled value on transient refresh failures.
          }
        });
      }
      return Promise.resolve(settledValueOf<T>(hit.settled));
    }
  }
  return cached(key, ms, read, revision, retryNullAfter);
};

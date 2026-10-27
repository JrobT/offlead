// Minimal, typed access to web-platform globals that exist in browsers,
// Node 18+ and Workers (timers, AbortController, DecompressionStream),
// without pulling DOM or Node types into core.

/** The part of AbortSignal that fetch needs. */
export interface AbortSignalLike {
  readonly aborted: boolean;
}

interface AbortControllerLike {
  readonly signal: AbortSignalLike;
  abort(reason?: unknown): void;
}

interface StreamReaderLike {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}

interface ReadableStreamLike {
  pipeThrough(transform: unknown): ReadableStreamLike;
  getReader(): StreamReaderLike;
}

type ReadableStreamCtor = new (source: {
  start(controller: { enqueue(chunk: Uint8Array): void; close(): void }): void;
}) => ReadableStreamLike;

const platform = globalThis as unknown as {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  AbortController?: new () => AbortControllerLike;
  DecompressionStream?: new (format: 'gzip') => unknown;
  ReadableStream?: ReadableStreamCtor;
};

export class TimeoutError extends Error {
  constructor(readonly ms: number) {
    super(`timed out after ${ms} ms`);
    this.name = 'TimeoutError';
  }
}

/**
 * Runs `task` with an abort signal that fires after `ms`. Rejects with
 * `TimeoutError` at the deadline even if the task ignores the signal.
 */
export function withTimeout<T>(
  ms: number,
  task: (signal: AbortSignalLike | undefined) => Promise<T>,
): Promise<T> {
  const controller = platform.AbortController ? new platform.AbortController() : undefined;
  let timer: unknown;
  const deadline = new Promise<never>((_, reject) => {
    timer = platform.setTimeout(() => {
      controller?.abort();
      reject(new TimeoutError(ms));
    }, ms);
  });
  return Promise.race([task(controller?.signal), deadline]).finally(() =>
    platform.clearTimeout(timer),
  );
}

/** Whether bytes start with the gzip magic number. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Gunzips with the platform's DecompressionStream. */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const Decompression = platform.DecompressionStream;
  const Stream = platform.ReadableStream;
  if (!Decompression || !Stream) throw new Error('DecompressionStream is not available');
  const reader = new Stream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  })
    .pipeThrough(new Decompression('gzip'))
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** A small least-recently-used cache. */
export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(readonly capacity: number) {}

  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

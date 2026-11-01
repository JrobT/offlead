// Entitlement store (SPEC decision 75).
//
// A tiny external store (no React dependency) that drives the UI, caches the
// answer in localStorage so the app works offline, and handles the grace
// period for refunds-in-flight.
//
// The store never throws: errors keep the current state and retry on the next
// call. The cached answer wins on boot (status: 'unlocked' or 'free').
import type { BillingAdapter, EntitlementStatus, PurchaseResult, RestoreResult } from './types';

export const UNLOCK_STORAGE_KEY = 'offlead.unlock.v1';

/** What the store exposes to every `useEntitlement` reader. */
export interface EntitlementState {
  status: EntitlementStatus;
  unlocked: boolean;
  price: string | null;
}

export interface EntitlementActions {
  refresh(): Promise<void>;
  purchase(): Promise<PurchaseResult>;
  restore(): Promise<RestoreResult>;
}

export type EntitlementStore = EntitlementState & EntitlementActions;

const GRACE_TTL_MS = 24 * 60 * 60 * 1000;

let current: EntitlementState = { status: 'unknown', unlocked: false, price: null };
const listeners = new Set<() => void>();
let adapter: BillingAdapter | null = null;
let pendingPurchase = false;

function publish(next: Partial<EntitlementState>): void {
  current = { ...current, ...next };
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readCache(storage: Storage | null): {
  status: EntitlementStatus;
  price: string | null;
  cachedAt?: number;
} {
  try {
    const raw = storage?.getItem(UNLOCK_STORAGE_KEY);
    if (!raw) return { status: 'unknown', price: null };
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { status: 'unknown', price: null };
    const status =
      parsed.status === 'unlocked' || parsed.status === 'free' ? parsed.status : 'unknown';
    const price = typeof parsed.price === 'string' ? parsed.price : null;
    const cachedAt = typeof parsed.cachedAt === 'number' ? parsed.cachedAt : undefined;
    return { status, price, cachedAt };
  } catch {
    return { status: 'unknown', price: null };
  }
}

/**
 * Saves the answer. `cachedAt` is when Play last confirmed ownership: pass `confirmedAt` when it
 * just did; otherwise the old value is kept, and it is dropped for anything but "unlocked".
 */
function writeCache(storage: Storage | null, state: EntitlementState, confirmedAt?: number): void {
  try {
    const existing = readCache(storage).cachedAt;
    const cachedAt = state.status === 'unlocked' ? (confirmedAt ?? existing) : undefined;
    storage?.setItem(
      UNLOCK_STORAGE_KEY,
      JSON.stringify({
        status: state.status,
        price: state.price,
        ...(cachedAt === undefined ? {} : { cachedAt }),
      }),
    );
  } catch {
    // Private mode or blocked storage: the state still holds for this session.
  }
}

/**
 * What a Play answer means for the state. Owned is confirmed (and stamped). Not owned keeps an
 * unlock Play confirmed in the last 24 hours: the adapter only says true or false, so a refund and
 * a transient empty answer look the same, and a refund takes at most a day to show. An answer that
 * throws never gets here: the caller keeps the state as it was.
 */
function resolveOwned(
  owned: boolean,
  price: string | null,
  storage: Storage | null,
  now = Date.now(),
): { state: EntitlementState; confirmedAt?: number } {
  if (owned) return { state: { status: 'unlocked', unlocked: true, price }, confirmedAt: now };
  const cache = readCache(storage);
  const inGrace =
    cache.status === 'unlocked' &&
    !pendingPurchase &&
    typeof cache.cachedAt === 'number' &&
    now - cache.cachedAt < GRACE_TTL_MS;
  return {
    state: inGrace
      ? { status: 'unlocked', unlocked: true, price }
      : { status: 'free', unlocked: false, price },
  };
}

/**
 * Initializes (or re-initializes) the store with an adapter.
 * Reads the cached answer, then refreshes from the adapter in the background.
 */
export function init(nextAdapter: BillingAdapter, storage: Storage | null = safeStorage()): void {
  adapter = nextAdapter;
  const cached = readCache(storage);

  if (cached.status === 'unlocked' || cached.status === 'free') {
    current = { status: cached.status, unlocked: cached.status !== 'free', price: cached.price };
  } else {
    current = { status: 'unknown', unlocked: false, price: null };
  }

  writeCache(storage, current);
  publish(current);

  // Refresh from the adapter in the background.
  void refreshSilent(storage);
}

/** Refreshes the store from the adapter. Never throws. */
export async function refresh(storage: Storage | null = safeStorage()): Promise<void> {
  if (!adapter) return;
  try {
    const owned = await adapter.queryOwned();
    const price = await adapter.getPrice();
    const { state, confirmedAt } = resolveOwned(owned, price, storage);
    current = state;
    writeCache(storage, current, confirmedAt);
    publish(current);
  } catch {
    // Adapter error: keep the current state.
  }
}

/** Refreshes without a caller waiting (background sync after init). */
async function refreshSilent(storage: Storage | null): Promise<void> {
  await refresh(storage);
}

/** Starts a purchase flow. Never throws. */
export async function purchase(storage: Storage | null = safeStorage()): Promise<PurchaseResult> {
  if (!adapter) return { kind: 'failed' };
  try {
    pendingPurchase = true;
    const result = await adapter.purchase();
    pendingPurchase = false;
    // Only update state when Play confirms (success). Pending stays pending until next refresh.
    if (result.kind === 'success') {
      const price = await adapter.getPrice().catch(() => current.price);
      current = { status: 'unlocked', unlocked: true, price };
      writeCache(storage, current, Date.now());
      publish(current);
    }
    return result;
  } catch {
    pendingPurchase = false;
    return { kind: 'failed' };
  }
}

/** Restores purchases. Never throws. */
export async function restore(storage: Storage | null = safeStorage()): Promise<RestoreResult> {
  if (!adapter) return { kind: 'offline' };
  try {
    const result = await adapter.restore();
    if (result.kind === 'found') {
      const price = await adapter.getPrice().catch(() => current.price);
      current = { status: 'unlocked', unlocked: true, price };
      writeCache(storage, current, Date.now());
      publish(current);
    }
    return result;
  } catch {
    return { kind: 'offline' };
  }
}

/** Returns the current state snapshot. */
export function getSnapshot(): EntitlementState {
  return current;
}

/** Forgets what is held in memory (after "Delete all data", and between tests). */
export function resetStore(): void {
  current = { status: 'unknown', unlocked: false, price: null };
  adapter = null;
  pendingPurchase = false;
  publish(current);
}

/** For testing: set the cached-at timestamp on the stored value. */
export function writeCachedAt(storage: Storage | null, atMs: number): void {
  try {
    const raw = storage?.getItem(UNLOCK_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    parsed.cachedAt = atMs;
    storage?.setItem(UNLOCK_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore.
  }
}

export { subscribe };

import 'fake-indexeddb/auto';

// Offlead Unlock: unit tests run as the unlocked app unless they say otherwise (the store is not
// started in tests, so without this every lock would show the free version). A test that wants the
// free version mocks '../lib/entitlement/useEntitlement' itself, which replaces this.
import { vi } from 'vitest';

vi.mock('./lib/entitlement/useEntitlement', () => ({
  useEntitlement: () => ({
    status: 'unlocked' as const,
    unlocked: true,
    price: '£4.99',
    purchase: () => Promise.resolve({ kind: 'success' as const }),
    restore: () => Promise.resolve({ kind: 'found' as const }),
    refresh: () => Promise.resolve(),
  }),
}));

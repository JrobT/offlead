// The free (locked) tier for tests (Offlead Unlock). `test-setup.ts` mocks `useEntitlement` as the
// unlocked app; a test file that wants the free app calls
// `vi.mock('../../lib/entitlement/useEntitlement', async () =>
//   (await import('./freeTierMock')).freeEntitlementModule)` (an async factory: a hoisted one can't
// use a top-level import).
export const freeEntitlementModule = {
  useEntitlement: () => ({
    status: 'free' as const,
    unlocked: false,
    price: '£4.99',
    purchase: () => Promise.resolve({ kind: 'cancelled' as const }),
    restore: () => Promise.resolve({ kind: 'not-found' as const }),
    refresh: () => Promise.resolve(),
  }),
};

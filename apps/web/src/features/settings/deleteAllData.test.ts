// The native half of "Delete all data" (privacy audit PRIV-04): the WebView HTTP cache and the
// exports folder, which only OffleadNativePlugin.clearWebData can reach.
import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ native: false }));
const native = vi.hoisted(() => ({
  clearWebData: vi.fn(async () => ({ cacheCleared: true, exportsDeleted: 2 })),
}));
vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  Capacitor: { isNativePlatform: () => platform.native, getPlatform: () => 'android' },
}));
vi.mock('../../lib/platform/offleadNative', () => ({ OffleadNative: native }));

import { OffleadDB } from '../../lib/db/schema';
import { clearNativeWebData, deleteAllData } from './deleteAllData';

const noJournal = { list: async () => [], clear: async () => {} };

afterEach(() => {
  platform.native = false;
  native.clearWebData.mockClear();
});

describe('clearNativeWebData', () => {
  it('asks the Android plugin to clear the WebView cache and the exports', async () => {
    platform.native = true;
    await clearNativeWebData();
    expect(native.clearWebData).toHaveBeenCalledTimes(1);
  });

  it('does nothing on the web', async () => {
    await clearNativeWebData();
    expect(native.clearWebData).not.toHaveBeenCalled();
  });
});

describe('deleteAllData on Android', () => {
  it('PRIV-04: clears the WebView cache and the exports along with everything else', async () => {
    platform.native = true;
    const db = new OffleadDB(`delete-native-${Date.now()}`);
    await db.walks.put({ id: 'w1' } as never);
    // A draft's fixes live in chunk rows (schema v2): they go too.
    await db.walkChunks.add({
      walkId: 'w1',
      fixes: [{ lat: 51.46, lng: -0.14, t: 1, accuracy: 5 }],
    });
    await deleteAllData(db, noJournal);
    expect(native.clearWebData).toHaveBeenCalledTimes(1);
    expect(await db.walks.count()).toBe(0);
    expect(await db.walkChunks.count()).toBe(0);
    db.close();
  });

  it('still deletes everything else, then reports it, when the native clear fails', async () => {
    const db = new OffleadDB(`delete-native-fail-${Date.now()}`);
    await db.walks.put({ id: 'w1' } as never);
    localStorage.setItem('offlead.theme', 'dark');
    const failing = vi.fn(async () => {
      throw new Error('Could not clear the WebView cache.');
    });
    await expect(deleteAllData(db, noJournal, failing)).rejects.toThrow('WebView cache');
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await db.walks.count()).toBe(0);
    expect(localStorage.getItem('offlead.theme')).toBeNull();
    db.close();
  });
});

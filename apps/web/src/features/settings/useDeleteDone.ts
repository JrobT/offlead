import { useEffect, useState } from 'react';
import { clearDeleteDone, deleteDonePending } from './deleteAllData';

/**
 * True on the Settings screen the reload after "Delete all data" opened. The flag is read in
 * render and cleared in an effect, after commit: a render React discards (Suspense, or a store
 * update mid-render on a slow phone) must not use it up.
 */
export function useDeleteDone(): boolean {
  const [done] = useState(deleteDonePending);
  useEffect(() => {
    if (done) clearDeleteDone();
  }, [done]);
  return done;
}

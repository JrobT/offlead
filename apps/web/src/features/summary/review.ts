import { Capacitor } from '@capacitor/core';
import { isShortWalk } from '../../lib/db/favourites';
import { OffleadNative } from '../../lib/platform/offleadNative';

export const REVIEW_WALKS_KEY = 'offlead.review.walks';
export const REVIEW_ASKED_KEY = 'offlead.review.asked';
export const REVIEW_AFTER_WALKS = 3;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function countCompletedWalk(durationSec: number, store: Storage | null = storage()): void {
  if (!Capacitor.isNativePlatform() || isShortWalk(durationSec)) return;
  try {
    store?.setItem(REVIEW_WALKS_KEY, String(Number(store.getItem(REVIEW_WALKS_KEY) ?? 0) + 1));
  } catch {
    return;
  }
}

export function askForReview(durationSec: number, store: Storage | null = storage()): boolean {
  if (!store || !Capacitor.isNativePlatform() || isShortWalk(durationSec)) return false;
  try {
    if (store.getItem(REVIEW_ASKED_KEY) === '1') return false;
    if (Number(store.getItem(REVIEW_WALKS_KEY)) < REVIEW_AFTER_WALKS) return false;
    store.setItem(REVIEW_ASKED_KEY, '1');
  } catch {
    return false;
  }
  void OffleadNative.requestReview().catch(() => undefined);
  return true;
}

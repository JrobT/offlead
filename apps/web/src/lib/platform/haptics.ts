// Haptics: `@capacitor/haptics` in the Android app, `navigator.vibrate` in the
// browser (Chrome on Android only; elsewhere it quietly does nothing). The
// native plugin is a dynamic import so the web bundle never carries it.
// A haptic is a nicety: it never throws and never waits on anything.
import { Capacitor } from '@capacitor/core';

/** `nudge`: a gentle single pulse (off route). `offer`: two short pulses. */
export type HapticKind = 'nudge' | 'offer';

const WEB_PATTERN: Record<HapticKind, number[]> = {
  nudge: [60],
  offer: [40, 80, 40],
};

export async function haptic(kind: HapticKind): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
      await Haptics.impact({ style: kind === 'nudge' ? ImpactStyle.Medium : ImpactStyle.Light });
      if (kind === 'offer') {
        await new Promise((resolve) => setTimeout(resolve, 120));
        await Haptics.impact({ style: ImpactStyle.Light });
      }
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(WEB_PATTERN[kind]);
    }
  } catch {
    // No vibration motor, or the plugin isn't there: nothing to do.
  }
}

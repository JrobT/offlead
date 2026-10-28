package app.offlead;

import java.util.ArrayList;
import java.util.List;

/**
 * Decides when live fixes go to the page (review S13). With the screen on, each
 * fix goes at once. With the screen off nobody is looking, and each delivery
 * wakes the WebView's renderer, so fixes are held and sent together at most
 * every {@code screenOffEveryMs}; the first fix after the screen comes back on
 * takes everything held with it. The journal already has every fix, so a held
 * fix that is never sent (the recording stops) is not lost.
 *
 * <p>Plain Java, so it runs in JVM tests. Thread-safe.
 */
final class FixBatcher<T> {

    private final long screenOffEveryMs;
    private final List<T> held = new ArrayList<>();
    private long lastSentAt = Long.MIN_VALUE;

    FixBatcher(long screenOffEveryMs) {
        this.screenOffEveryMs = screenOffEveryMs;
    }

    /** Takes one fix; returns the batch to send now (in order), or null to hold it. */
    synchronized List<T> offer(T fix, boolean interactive, long nowMs) {
        held.add(fix);
        boolean due = lastSentAt == Long.MIN_VALUE || nowMs - lastSentAt >= screenOffEveryMs;
        if (!interactive && !due) return null;
        List<T> batch = new ArrayList<>(held);
        held.clear();
        lastSentAt = nowMs;
        return batch;
    }

    /** Forgets held fixes (a new recording starts its own count). */
    synchronized void clear() {
        held.clear();
        lastSentAt = Long.MIN_VALUE;
    }
}

package app.offlead;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class WalkStatsTest {

    /** Metres north of a point, in degrees of latitude. */
    private static double north(double metres) {
        return metres / 111_195.0;
    }

    @Test
    public void countsSteadyWalkingAndIgnoresRepeats() {
        WalkStats stats = new WalkStats(0);
        // 100 fixes, 1.2 m/s, one a second, due north: 118.8 m.
        for (int i = 0; i < 100; i++) assertTrue(stats.add(51.46 + north(1.2 * i), -0.14, i * 1000L, 4));
        assertFalse(stats.add(51.46, -0.14, 99_000L, 4)); // same time again
        assertEquals(100, stats.fixes());
        assertEquals(118.8, stats.distanceM(), 6); // counted in >= 5 m steps
    }

    @Test
    public void ignoresPoorFixesAndJumps() {
        WalkStats stats = new WalkStats(0);
        stats.add(51.46, -0.14, 0, 5);
        stats.add(51.46 + north(300), -0.14, 1000, 50); // poor accuracy: ignored
        stats.add(51.46 + north(60), -0.14, 2000, 5); // 60 m in 2 s: a jump
        assertEquals(0, stats.distanceM(), 0.001);
        stats.add(51.46 + north(20), -0.14, 20_000, 5); // 20 m in 20 s: walking
        assertEquals(20, stats.distanceM(), 0.5);
        assertEquals(4, stats.fixes());
    }

    @Test
    public void countsNoDistanceWhilePaused() {
        WalkStats stats = new WalkStats(0);
        stats.add(51.46, -0.14, 0, 5);
        stats.setPaused(true);
        stats.add(51.46 + north(50), -0.14, 60_000, 5); // moved 50 m during the pause
        stats.setPaused(false);
        stats.add(51.46 + north(60), -0.14, 70_000, 5); // 10 m after resuming
        assertEquals(10, stats.distanceM(), 0.5);
    }

    @Test
    public void replaysAJournalWithItsPausesAfterAKill() throws Exception {
        // N6: the service was killed; the journal is replayed into a fresh WalkStats. Fixes
        // journaled while paused moved 50 m, which must not count, as it didn't live.
        JSONArray journal = new JSONArray();
        journal.put(point(0, 0, false));
        journal.put(point(50, 60_000, true)); // moved 50 m during the pause
        journal.put(point(60, 70_000, false)); // 10 m after resuming
        WalkStats stats = new WalkStats(0);
        stats.replay(journal);
        assertEquals(10, stats.distanceM(), 0.5);
        assertEquals(3, stats.fixes());
        assertEquals(70_000L, stats.lastT());
        // The session that follows starts unpaused (the page says otherwise if it is paused).
        stats.add(51.46 + north(80), -0.14, 80_000, 5);
        assertEquals(30, stats.distanceM(), 0.5);
    }

    @Test
    public void replayEndingInAPauseLeavesTheNextSessionUnpaused() throws Exception {
        JSONArray journal = new JSONArray();
        journal.put(point(0, 0, false));
        journal.put(point(40, 30_000, true));
        WalkStats stats = new WalkStats(0);
        stats.replay(journal);
        assertEquals(0, stats.distanceM(), 0.001);
        stats.add(51.46 + north(60), -0.14, 40_000, 5); // 20 m from where the pause left off
        assertEquals(20, stats.distanceM(), 0.5);
    }

    private static JSONObject point(double metresNorth, long t, boolean paused) throws Exception {
        JSONObject p = new JSONObject();
        p.put("lat", 51.46 + north(metresNorth));
        p.put("lng", -0.14);
        p.put("t", t);
        p.put("accuracy", 5);
        if (paused) p.put("paused", true);
        return p;
    }

    @Test
    public void ignoresJitterWhileStandingStill() {
        WalkStats stats = new WalkStats(0);
        for (int i = 0; i < 60; i++) stats.add(51.46 + north(i % 2 == 0 ? 0 : 3), -0.14, i * 1000L, 6);
        assertEquals(0, stats.distanceM(), 0.001);
    }

    @Test
    public void formatsLikeTheApp() {
        assertEquals("0 m", WalkStats.formatKm(0));
        assertEquals("850 m", WalkStats.formatKm(846));
        assertEquals("1.0 km", WalkStats.formatKm(996));
        assertEquals("2.9 km", WalkStats.formatKm(2897));
        assertEquals("1.8 mi", WalkStats.formatMiles(2897));
        assertEquals("0 min", WalkStats.formatElapsed(59_999));
        assertEquals("12 min", WalkStats.formatElapsed(12 * 60_000 + 30_000));
        assertEquals("1 h 05 min", WalkStats.formatElapsed(65 * 60_000));
    }

    @Test
    public void expandsTheNotificationTemplate() {
        WalkStats stats = new WalkStats(1_000);
        stats.add(51.46, -0.14, 1_000, 4);
        stats.add(51.46 + north(1200), -0.14, 1_000_000, 4);
        assertEquals(
            "16 min · 1.2 km · 0.7 mi",
            stats.expand("{time} · {distance} · {distance_mi}", 1_000 + 16 * 60_000 + 5_000)
        );
        assertEquals("Walk paused", stats.expand("Walk paused", 0));
        assertEquals("", stats.expand(null, 0));
    }

    @Test
    public void leavesPausedTimeOutOfTheTime() {
        WalkStats stats = new WalkStats(1_000);
        stats.setPausedMs(6 * 60_000);
        assertEquals("10 min", stats.expand("{time}", 1_000 + 16 * 60_000 + 5_000));
        stats.setPausedMs(-5);
        assertEquals("16 min", stats.expand("{time}", 1_000 + 16 * 60_000 + 5_000));
    }
}

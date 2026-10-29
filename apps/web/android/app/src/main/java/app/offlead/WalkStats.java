package app.offlead;

import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Running time and distance for the recording notification, worked out in
 * the location service so it stays current with the screen off.
 *
 * <p>This is a display figure only. The page re-filters the raw track with
 * core's {@code trackFilter} for everything it shows and saves; this keeps to
 * the same gates in a simpler form: fixes worse than 20 m are ignored, a step
 * counts once it is at least 5 m (or half the fix's accuracy) from the last
 * counted point, and a step implying more than 15 km/h (after half the larger
 * accuracy as slack) is a GPS jump and is skipped.
 *
 * <p>Notification text is a template: {@code {distance}} ("850 m", "2.9 km"),
 * {@code {distance_mi}} ("1.8 mi") and {@code {time}} ("12 min", "1 h 05 min")
 * are filled in here. Plain java, so it runs in JVM unit tests (WalkStatsTest).
 */
final class WalkStats {

    static final double MAX_ACCURACY_M = 20;
    static final double MIN_STEP_M = 5;
    static final double MAX_SPEED_MPS = 15 / 3.6;
    static final double ACCURACY_SLACK = 0.5;
    private static final double EARTH_RADIUS_M = 6_371_008.8;
    private static final double METRES_PER_MILE = 1609.344;

    private final long startedAt;
    /** Time spent paused, from the page: `{time}` counts walking time only. */
    private long pausedMs;
    /** True while the walk is paused: fixes still count, but moving adds no distance. */
    private boolean paused;
    private double distanceM;
    private int fixes;
    private boolean hasAnchor;
    private double anchorLat;
    private double anchorLng;
    private long anchorT;
    private double anchorAccuracy;
    private long lastT = Long.MIN_VALUE;

    WalkStats(long startedAt) {
        this.startedAt = startedAt;
    }

    void setPausedMs(long ms) {
        pausedMs = Math.max(0, ms);
    }

    void setPaused(boolean paused) {
        this.paused = paused;
    }

    long startedAt() {
        return startedAt;
    }

    double distanceM() {
        return distanceM;
    }

    int fixes() {
        return fixes;
    }

    /** The last fix's time, or Long.MIN_VALUE before the first. */
    long lastT() {
        return lastT;
    }

    /**
     * Counts the fixes of a journal written before the service was killed, each as paused or
     * not as it was when it was taken (its {@code "paused"} mark, walking review N6), then
     * leaves the count unpaused: the new session starts unpaused, and the page says otherwise.
     */
    void replay(JSONArray journal) throws JSONException {
        for (int i = 0; i < journal.length(); i++) {
            JSONObject p = journal.getJSONObject(i);
            setPaused(p.optBoolean("paused", false));
            add(p.getDouble("lat"), p.getDouble("lng"), p.getLong("t"), p.getDouble("accuracy"));
        }
        setPaused(false);
    }

    /** Counts one fix. Returns false (and ignores it) if it is not newer than the last one. */
    boolean add(double lat, double lng, long t, double accuracy) {
        if (t <= lastT) return false;
        lastT = t;
        fixes++;
        if (!(accuracy <= MAX_ACCURACY_M)) return true;
        if (!hasAnchor || paused) {
            // While paused the anchor follows the walker, so the step on resume is small.
            setAnchor(lat, lng, t, accuracy);
            return true;
        }
        double step = haversineM(anchorLat, anchorLng, lat, lng);
        if (step < Math.max(MIN_STEP_M, accuracy / 2)) return true;
        double seconds = Math.max(0.001, (t - anchorT) / 1000.0);
        double slack = ACCURACY_SLACK * Math.max(accuracy, anchorAccuracy);
        if ((step - slack) / seconds > MAX_SPEED_MPS) return true;
        distanceM += step;
        setAnchor(lat, lng, t, accuracy);
        return true;
    }

    private void setAnchor(double lat, double lng, long t, double accuracy) {
        hasAnchor = true;
        anchorLat = lat;
        anchorLng = lng;
        anchorT = t;
        anchorAccuracy = accuracy;
    }

    /** The template with its placeholders filled in for {@code now}. */
    String expand(String template, long now) {
        if (template == null) return "";
        return template
            .replace("{distance_mi}", formatMiles(distanceM))
            .replace("{distance}", formatKm(distanceM))
            .replace("{time}", formatElapsed(Math.max(0, now - startedAt - pausedMs)));
    }

    /** "850 m" under 1 km (to 10 m), then "2.9 km" (core's formatDistance, km). */
    static String formatKm(double metres) {
        double m = Math.max(0, metres);
        long rounded10 = Math.round(m / 10) * 10;
        if (rounded10 < 1000) return rounded10 + " m";
        return String.format(Locale.UK, "%.1f km", Math.round(m / 100) / 10.0);
    }

    /** "1.8 mi" (miles always as miles; UK walkers don't use yards). */
    static String formatMiles(double metres) {
        return String.format(Locale.UK, "%.1f mi", Math.round(Math.max(0, metres) / METRES_PER_MILE * 10) / 10.0);
    }

    /** "0 min", "12 min", "1 h 05 min": whole minutes, so the text changes once a minute. */
    static String formatElapsed(long ms) {
        long minutes = Math.max(0, ms) / 60_000;
        if (minutes < 60) return minutes + " min";
        return String.format(Locale.UK, "%d h %02d min", minutes / 60, minutes % 60);
    }

    static double haversineM(double lat1, double lng1, double lat2, double lng2) {
        double rad = Math.PI / 180;
        double dLat = (lat2 - lat1) * rad;
        double dLng = (lng2 - lng1) * rad;
        double h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.pow(Math.sin(dLng / 2), 2);
        return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
    }
}

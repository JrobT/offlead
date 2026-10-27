package app.offlead;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The walk journal: an append-only JSONL file of track points
 * ({@code {"lat","lng","t","accuracy"}}), one per line. It survives a kill
 * because every append is fsynced; a kill mid-append can leave a torn last
 * line, which {@link #append} starts after and {@link #read} skips.
 *
 * <p>Plain java.io + org.json, so it runs in JVM unit tests (WalkJournalTest).
 */
final class WalkJournal {

    private WalkJournal() {}

    /** Appends the points and fsyncs. Starts on a fresh line if the previous write was torn. */
    static void append(File file, JSONArray points) throws IOException, JSONException {
        StringBuilder lines = new StringBuilder();
        if (endsMidLine(file)) lines.append('\n');
        for (int i = 0; i < points.length(); i++) {
            lines.append(points.getJSONObject(i).toString()).append('\n');
        }
        try (FileOutputStream out = new FileOutputStream(file, true)) {
            out.write(lines.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
    }

    /** True if the file is non-empty and its last byte isn't a newline (a torn write). */
    static boolean endsMidLine(File file) throws IOException {
        if (!file.exists() || file.length() == 0) return false;
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            raf.seek(raf.length() - 1);
            return raf.read() != '\n';
        }
    }

    /** The valid points, in file order. Torn and invalid lines are skipped. */
    static JSONArray read(File file) throws IOException {
        JSONArray points = new JSONArray();
        if (!file.exists()) return points;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                JSONObject point = parsePoint(line);
                if (point != null) points.put(point);
            }
        }
        return points;
    }

    /**
     * One journal line as a clean point, or null if it's torn or not a valid
     * point: finite lat in [-90, 90], lng in [-180, 180], finite t, and a
     * finite accuracy ≥ 0.
     */
    static JSONObject parsePoint(String line) {
        if (line == null || line.isEmpty()) return null;
        try {
            JSONObject raw = new JSONObject(line);
            double lat = raw.getDouble("lat");
            double lng = raw.getDouble("lng");
            double t = raw.getDouble("t");
            double accuracy = raw.getDouble("accuracy");
            if (!Double.isFinite(lat) || lat < -90 || lat > 90) return null;
            if (!Double.isFinite(lng) || lng < -180 || lng > 180) return null;
            if (!Double.isFinite(t) || !Double.isFinite(accuracy) || accuracy < 0) return null;
            JSONObject point = new JSONObject();
            point.put("lat", lat);
            point.put("lng", lng);
            point.put("t", (long) t);
            point.put("accuracy", accuracy);
            return point;
        } catch (JSONException e) {
            return null;
        }
    }
}

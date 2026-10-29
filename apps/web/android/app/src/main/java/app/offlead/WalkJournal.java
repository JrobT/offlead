package app.offlead;

import java.io.BufferedReader;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.RandomAccessFile;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.function.LongSupplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The walk journal: an append-only JSONL file of track points
 * ({@code {"lat","lng","t","accuracy"}}, plus {@code "paused":true} for a fix
 * taken while the walk was paused), one per line, in
 * {@code files/journal/<walkId>.jsonl}. The paused mark lets a service that
 * was killed replay the journal into its notification figures without
 * counting what was walked during a pause (walking review N6).
 *
 * <p>During a walk the location service holds a {@link Writer} open and
 * appends every fix the moment it arrives, on its own thread (decision 43), so
 * the journal no longer depends on the WebView being alive. A plain
 * {@code write()} reaches the kernel at once and survives the process being
 * killed; {@link Writer} also fsyncs at most every few seconds so a power cut
 * loses no more than that, and fsyncs the directory when it creates the file
 * so the new entry itself survives a power cut.
 *
 * <p>A kill mid-append can leave a torn last line, which appends start after
 * and {@link #read} skips.
 *
 * <p>Plain java.io + org.json, so it runs in JVM unit tests (WalkJournalTest).
 */
final class WalkJournal {

    /** The journal directory inside the app's private files dir. */
    static final String DIR = "journal";
    static final String SUFFIX = ".jsonl";

    private WalkJournal() {}

    /** The journal file of a walk inside {@code dir}. */
    static File fileFor(File dir, String walkId) {
        return new File(dir, walkId + SUFFIX);
    }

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
        return read(file, Double.NEGATIVE_INFINITY);
    }

    /**
     * The valid points with {@code t > afterT}, in file order: the page passes
     * the last fix time it already has, so a long walk's whole journal doesn't
     * cross the bridge on every screen-on (review S12).
     */
    static JSONArray read(File file, double afterT) throws IOException {
        JSONArray points = new JSONArray();
        if (!file.exists()) return points;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                JSONObject point = parsePoint(line);
                if (point != null && point.optDouble("t") > afterT) points.put(point);
            }
        }
        return points;
    }

    /**
     * Walk ids that have a journal in {@code dir}, sorted. Only names that
     * pass {@code safeName} count, so a stray file is never handed to the page.
     */
    static List<String> list(File dir, java.util.function.Predicate<String> safeName) {
        List<String> ids = new ArrayList<>();
        File[] files = dir.listFiles();
        if (files == null) return ids;
        for (File file : files) {
            String name = file.getName();
            if (!file.isFile() || !name.endsWith(SUFFIX)) continue;
            String id = name.substring(0, name.length() - SUFFIX.length());
            if (safeName.test(id)) ids.add(id);
        }
        Collections.sort(ids);
        return ids;
    }

    /**
     * fsyncs a directory, so an entry just created in it survives a power cut
     * (the file's own fsync doesn't cover its directory entry). Linux allows
     * opening a directory read-only and fsyncing that descriptor.
     */
    static void syncDirectory(File dir) throws IOException {
        try (FileChannel channel = FileChannel.open(dir.toPath(), StandardOpenOption.READ)) {
            channel.force(true);
        }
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
            if (!isValid(lat, lng, t, accuracy)) return null;
            JSONObject point = new JSONObject();
            point.put("lat", lat);
            point.put("lng", lng);
            point.put("t", (long) t);
            point.put("accuracy", accuracy);
            if (raw.optBoolean("paused", false)) point.put("paused", true);
            return point;
        } catch (JSONException e) {
            return null;
        }
    }

    static boolean isValid(double lat, double lng, double t, double accuracy) {
        if (!Double.isFinite(lat) || lat < -90 || lat > 90) return false;
        if (!Double.isFinite(lng) || lng < -180 || lng > 180) return false;
        return Double.isFinite(t) && Double.isFinite(accuracy) && accuracy >= 0;
    }

    /** One point as a journal line, without the newline. */
    static String line(double lat, double lng, long t, double accuracy) {
        return line(lat, lng, t, accuracy, false);
    }

    /** One point as a journal line, without the newline; {@code paused} marks a fix taken while paused. */
    static String line(double lat, double lng, long t, double accuracy, boolean paused) {
        // Locale.ROOT: a decimal point whatever the phone's language. %s on a
        // double is Double.toString, which round-trips exactly.
        return String.format(
            Locale.ROOT,
            "{\"lat\":%s,\"lng\":%s,\"t\":%d,\"accuracy\":%s%s}",
            lat,
            lng,
            t,
            accuracy,
            paused ? ",\"paused\":true" : ""
        );
    }

    /**
     * Keeps one walk's journal open for the length of a recording and appends
     * one line per fix. Each append is a single {@code write()}, so it is in
     * the kernel (and survives a kill) when this returns; {@link #append}
     * fsyncs too once {@code syncEveryMs} has passed since the last fsync.
     * Not thread-safe: the location service uses it from one thread.
     */
    static final class Writer implements Closeable {

        private final File file;
        private final long syncEveryMs;
        private final LongSupplier clock;
        private final boolean created;
        private FileOutputStream out;
        private long lastSyncAt;
        private int appended;
        private int syncs;
        private int reopened;
        private boolean dirty;

        /**
         * Opens (or creates) the journal. A new file is fsynced together with
         * its directory before this returns; an existing one is continued, on
         * a fresh line if its last write was torn.
         */
        Writer(File file, long syncEveryMs, LongSupplier clock) throws IOException {
            this.file = file;
            this.syncEveryMs = syncEveryMs;
            this.clock = clock;
            created = !file.exists();
            open();
        }

        private void open() throws IOException {
            File dir = file.getParentFile();
            if (dir != null && !dir.isDirectory() && !dir.mkdirs()) {
                throw new IOException("Could not create " + dir.getName());
            }
            boolean isNew = !file.exists();
            boolean torn = endsMidLine(file);
            out = new FileOutputStream(file, true);
            if (torn) out.write('\n');
            if (isNew || torn) {
                out.getFD().sync();
                syncs++;
            }
            if (isNew && dir != null) syncDirectory(dir);
            lastSyncAt = clock.getAsLong();
            dirty = false;
        }

        /** True if this writer created the file (a new walk, not a resumed one). */
        boolean created() {
            return created;
        }

        /**
         * Appends one point. Returns true if this append also fsynced. If the
         * file has been deleted meanwhile (the page folded the journal into
         * Dexie and cleared it mid-walk), a fresh file is started, so later
         * fixes never go to an unlinked file.
         */
        boolean append(double lat, double lng, long t, double accuracy) throws IOException {
            return append(lat, lng, t, accuracy, false);
        }

        /** As {@link #append(double, double, long, double)}; {@code paused} marks a fix taken while paused. */
        boolean append(double lat, double lng, long t, double accuracy, boolean paused) throws IOException {
            if (!file.exists()) {
                try {
                    out.close();
                } catch (IOException ignored) {
                    // the old descriptor points at a deleted file
                }
                open();
                reopened++;
            }
            out.write((line(lat, lng, t, accuracy, paused) + "\n").getBytes(StandardCharsets.UTF_8));
            appended++;
            dirty = true;
            if (clock.getAsLong() - lastSyncAt >= syncEveryMs) {
                sync();
                return true;
            }
            return false;
        }

        /** fsyncs the file if anything was written since the last fsync. */
        void sync() throws IOException {
            if (!dirty) return;
            out.getFD().sync();
            dirty = false;
            syncs++;
            lastSyncAt = clock.getAsLong();
        }

        int appended() {
            return appended;
        }

        int syncs() {
            return syncs;
        }

        /** Times a deleted file was replaced by a fresh one. */
        int reopened() {
            return reopened;
        }

        long bytes() {
            return file.length();
        }

        /** The last fsync, on the writer's clock. */
        long lastSyncAt() {
            return lastSyncAt;
        }

        @Override
        public void close() throws IOException {
            try {
                sync();
            } finally {
                out.close();
            }
        }
    }
}

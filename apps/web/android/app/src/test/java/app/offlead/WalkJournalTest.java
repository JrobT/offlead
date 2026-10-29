package app.offlead;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class WalkJournalTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static String line(double lat, double lng, long t, double accuracy) {
        return "{\"lat\":" + lat + ",\"lng\":" + lng + ",\"t\":" + t + ",\"accuracy\":" + accuracy + "}";
    }

    private static void write(File file, String text) throws IOException {
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    @Test
    public void readSkipsATornLastLine() throws Exception {
        File file = tmp.newFile("walk.jsonl");
        write(file, line(51.46, -0.14, 1000, 5) + "\n" + line(51.47, -0.14, 2000, 5) + "\n{\"lat\":51.48,\"ln");

        JSONArray points = WalkJournal.read(file);

        assertEquals(2, points.length());
        assertEquals(2000L, points.getJSONObject(1).getLong("t"));
    }

    @Test
    public void readAfterTSkipsWhatThePageAlreadyHas() throws Exception {
        File file = tmp.newFile("walk.jsonl");
        write(file, line(51.46, -0.14, 1000, 5) + "\n" + line(51.47, -0.14, 2000, 5) + "\n" + line(51.48, -0.14, 3000, 5) + "\n");

        JSONArray points = WalkJournal.read(file, 2000);

        assertEquals(1, points.length());
        assertEquals(3000L, points.getJSONObject(0).getLong("t"));
        assertEquals(3, WalkJournal.read(file, Double.NEGATIVE_INFINITY).length());
    }

    @Test
    public void appendAfterATornLineStartsANewLine() throws Exception {
        File file = tmp.newFile("walk.jsonl");
        write(file, line(51.46, -0.14, 1000, 5) + "\n{\"lat\":51.4");
        assertTrue(WalkJournal.endsMidLine(file));

        JSONArray batch = new JSONArray().put(new JSONObject(line(51.47, -0.14, 2000, 4)));
        WalkJournal.append(file, batch);

        assertFalse(WalkJournal.endsMidLine(file));
        JSONArray points = WalkJournal.read(file);
        assertEquals(2, points.length());
        assertEquals(2000L, points.getJSONObject(1).getLong("t"));
        String text = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        assertTrue(text.contains("{\"lat\":51.4\n{"));
    }

    @Test
    public void appendCreatesTheFileAndKeepsOrder() throws Exception {
        File file = new File(tmp.getRoot(), "new.jsonl");
        JSONArray first = new JSONArray().put(new JSONObject(line(51.46, -0.14, 1000, 5)));
        JSONArray second = new JSONArray()
            .put(new JSONObject(line(51.47, -0.14, 2000, 5)))
            .put(new JSONObject(line(51.48, -0.14, 3000, 5)));

        WalkJournal.append(file, first);
        WalkJournal.append(file, second);

        JSONArray points = WalkJournal.read(file);
        assertEquals(3, points.length());
        assertEquals(1000L, points.getJSONObject(0).getLong("t"));
        assertEquals(3000L, points.getJSONObject(2).getLong("t"));
    }

    @Test
    public void readSkipsInvalidPoints() throws Exception {
        File file = tmp.newFile("walk.jsonl");
        write(file, String.join("\n",
            line(51.46, -0.14, 1000, 5),
            "{\"lat\":null,\"lng\":-0.14,\"t\":1100,\"accuracy\":5}",
            line(91, -0.14, 1200, 5),
            line(51.46, -181, 1300, 5),
            line(51.46, -0.14, 1400, -1),
            "{\"lat\":51.46,\"lng\":-0.14,\"accuracy\":5}",
            "{\"lat\":\"NaN\",\"lng\":-0.14,\"t\":1500,\"accuracy\":5}",
            "[1,2,3]",
            "not json",
            "",
            line(51.47, -0.14, 2000, 0)) + "\n");

        JSONArray points = WalkJournal.read(file);

        assertEquals(2, points.length());
        assertEquals(1000L, points.getJSONObject(0).getLong("t"));
        assertEquals(2000L, points.getJSONObject(1).getLong("t"));
    }

    @Test
    public void missingFileReadsAsEmpty() throws Exception {
        assertEquals(0, WalkJournal.read(new File(tmp.getRoot(), "none.jsonl")).length());
        assertFalse(WalkJournal.endsMidLine(new File(tmp.getRoot(), "none.jsonl")));
    }

    @Test
    public void parsePointRejectsEmptyLines() {
        assertNull(WalkJournal.parsePoint(""));
        assertNull(WalkJournal.parsePoint(null));
    }

    @Test
    public void safeNameNeedsALeadingLetterOrDigit() {
        assertTrue(OffleadNativePlugin.SAFE_NAME.matcher("01a17d3b-9b1c-7a71-9aba-87d4eed809e2").matches());
        assertTrue(OffleadNativePlugin.SAFE_NAME.matcher("walk-01a17d3b.geojson").matches());
        assertFalse(OffleadNativePlugin.SAFE_NAME.matcher(".hidden").matches());
        assertFalse(OffleadNativePlugin.SAFE_NAME.matcher("..").matches());
        assertFalse(OffleadNativePlugin.SAFE_NAME.matcher("-rf").matches());
        assertFalse(OffleadNativePlugin.SAFE_NAME.matcher("../escape").matches());
        assertFalse(OffleadNativePlugin.SAFE_NAME.matcher("").matches());
    }

    // ---- Writer (the recorder's per-fix journal) ------------------------------

    @Test
    public void writerCreatesTheDirAndFileAndAppendsOneLinePerFix() throws Exception {
        File file = new File(new File(tmp.getRoot(), "journal"), "w1.jsonl");
        AtomicLong now = new AtomicLong(0);
        try (WalkJournal.Writer writer = new WalkJournal.Writer(file, 5000, now::get)) {
            assertTrue(writer.created());
            assertTrue(file.exists());
            assertEquals(1, writer.syncs()); // the new file, before any fix
            writer.append(51.46, -0.14, 1000, 4.5);
            writer.append(51.47, -0.15, 2000, 3);
            assertEquals(2, writer.appended());
            // Written through (not buffered): a reader sees both before close or fsync.
            assertEquals(2, WalkJournal.read(file).length());
        }
        JSONArray points = WalkJournal.read(file);
        assertEquals(1000L, points.getJSONObject(0).getLong("t"));
        assertEquals(4.5, points.getJSONObject(0).getDouble("accuracy"), 0);
        assertEquals(-0.15, points.getJSONObject(1).getDouble("lng"), 0);
    }

    @Test
    public void writerFsyncsAtMostEverySyncInterval() throws Exception {
        File file = new File(tmp.getRoot(), "w2.jsonl");
        AtomicLong now = new AtomicLong(0);
        try (WalkJournal.Writer writer = new WalkJournal.Writer(file, 5000, now::get)) {
            int start = writer.syncs();
            for (int i = 0; i < 4; i++) {
                now.addAndGet(1000);
                assertFalse(writer.append(51.46, -0.14, 1000 + i, 5));
            }
            now.addAndGet(1000); // 5 s since the last fsync
            assertTrue(writer.append(51.46, -0.14, 2000, 5));
            assertEquals(start + 1, writer.syncs());
            assertEquals(5000, writer.lastSyncAt());
            writer.sync();
            assertEquals(start + 1, writer.syncs()); // nothing new to sync
        }
    }

    @Test
    public void writerContinuesAnExistingJournalAfterATornLine() throws Exception {
        File file = tmp.newFile("w3.jsonl");
        write(file, line(51.46, -0.14, 1000, 5) + "\n{\"lat\":51.4");
        try (WalkJournal.Writer writer = new WalkJournal.Writer(file, 5000, () -> 0L)) {
            assertFalse(writer.created());
            writer.append(51.47, -0.14, 2000, 5);
        }
        JSONArray points = WalkJournal.read(file);
        assertEquals(2, points.length());
        assertEquals(2000L, points.getJSONObject(1).getLong("t"));
    }

    @Test
    public void writerStartsAFreshFileIfTheJournalIsDeletedMidWalk() throws Exception {
        File file = new File(tmp.getRoot(), "w4.jsonl");
        try (WalkJournal.Writer writer = new WalkJournal.Writer(file, 5000, () -> 0L)) {
            writer.append(51.46, -0.14, 1000, 5);
            assertTrue(file.delete()); // the page folded it into Dexie and cleared it
            writer.append(51.47, -0.14, 2000, 5);
            writer.append(51.48, -0.14, 3000, 5);
            assertEquals(1, writer.reopened());
        }
        JSONArray points = WalkJournal.read(file);
        assertEquals(2, points.length());
        assertEquals(2000L, points.getJSONObject(0).getLong("t"));
    }

    @Test
    public void pausedFixesAreMarkedAndReadBack() throws Exception {
        // N6: a fix taken while the walk was paused carries "paused", so a replay after a kill
        // can leave its movement out; others are plain points as before.
        assertNull(WalkJournal.parsePoint(WalkJournal.line(51.46, -0.14, 1000, 5)).opt("paused"));
        JSONObject paused = WalkJournal.parsePoint(WalkJournal.line(51.46, -0.14, 2000, 5, true));
        assertEquals(true, paused.getBoolean("paused"));
        File file = new File(tmp.getRoot(), "journal/w.jsonl");
        try (WalkJournal.Writer writer = new WalkJournal.Writer(file, 60_000, () -> 0L)) {
            writer.append(51.46, -0.14, 1000, 5, false);
            writer.append(51.46, -0.14, 2000, 5, true);
        }
        JSONArray points = WalkJournal.read(file);
        assertEquals(false, points.getJSONObject(0).has("paused"));
        assertEquals(true, points.getJSONObject(1).getBoolean("paused"));
    }

    @Test
    public void linesUseADecimalPointAndRoundTrip() throws Exception {
        java.util.Locale saved = java.util.Locale.getDefault();
        java.util.Locale.setDefault(java.util.Locale.GERMANY); // a decimal comma
        try {
            String text = WalkJournal.line(51.4595123, -0.1416007, 1700000000123L, 3.25);
            JSONObject point = WalkJournal.parsePoint(text);
            assertEquals(51.4595123, point.getDouble("lat"), 0);
            assertEquals(-0.1416007, point.getDouble("lng"), 0);
            assertEquals(1700000000123L, point.getLong("t"));
            assertEquals(3.25, point.getDouble("accuracy"), 0);
        } finally {
            java.util.Locale.setDefault(saved);
        }
    }

    @Test
    public void listReturnsSafeWalkIdsOnly() throws Exception {
        File dir = tmp.newFolder("journal");
        for (String name : Arrays.asList("b-2.jsonl", "a-1.jsonl", ".hidden.jsonl", "notes.txt", "c-3.jsonl.tmp")) {
            write(new File(dir, name), "");
        }
        assertTrue(new File(dir, "d-4.jsonl").mkdir()); // a directory, not a journal
        assertEquals(
            Arrays.asList("a-1", "b-2"),
            WalkJournal.list(dir, id -> OffleadNativePlugin.SAFE_NAME.matcher(id).matches())
        );
        assertTrue(WalkJournal.list(new File(tmp.getRoot(), "missing"), id -> true).isEmpty());
    }

    @Test
    public void syncDirectoryWorksOnADirectory() throws Exception {
        WalkJournal.syncDirectory(tmp.newFolder("synced"));
    }
}

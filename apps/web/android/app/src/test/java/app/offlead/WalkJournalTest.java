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
}

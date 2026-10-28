package app.offlead;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The file half of OffleadNativePlugin.clearWebData ("Delete all data", PRIV-04). */
public class ClearWebDataTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static void write(File file, String text) throws IOException {
        Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    public void deletesEveryExportButKeepsTheFolder() throws Exception {
        File exports = tmp.newFolder("exports");
        write(new File(exports, "walk-1.gpx"), "<gpx/>");
        write(new File(exports, "walk-2.json"), "{}");
        File nested = new File(exports, "old");
        assertTrue(nested.mkdir());
        write(new File(nested, "walk-0.gpx"), "<gpx/>");

        assertEquals(3, OffleadNativePlugin.deleteContents(exports));
        assertTrue(exports.isDirectory());
        assertArrayEquals(new String[0], exports.list());
    }

    @Test
    public void aMissingOrNullFolderHasNothingToDelete() {
        assertEquals(0, OffleadNativePlugin.deleteContents(null));
        assertEquals(0, OffleadNativePlugin.deleteContents(new File(tmp.getRoot(), "never-made")));
    }

    @Test
    public void leavesFilesOutsideTheFolderAlone() throws Exception {
        File exports = tmp.newFolder("exports");
        File journal = tmp.newFolder("journal");
        File walk = new File(journal, "w1.jsonl");
        write(walk, "{}");
        write(new File(exports, "walk-1.gpx"), "<gpx/>");

        assertEquals(1, OffleadNativePlugin.deleteContents(exports));
        assertTrue(walk.exists());
    }

    @Test
    public void doesNotFollowASymbolicLinkOutOfTheFolder() throws Exception {
        File exports = tmp.newFolder("exports");
        File elsewhere = tmp.newFolder("elsewhere");
        File kept = new File(elsewhere, "keep.txt");
        write(kept, "keep");
        Files.createSymbolicLink(new File(exports, "link").toPath(), elsewhere.toPath());

        assertEquals(1, OffleadNativePlugin.deleteContents(exports));
        assertTrue(kept.exists());
        assertFalse(new File(exports, "link").exists());
    }

    @Test
    public void reportsAFileItCouldNotDelete() throws Exception {
        File exports = tmp.newFolder("exports");
        File locked = new File(exports, "locked");
        assertTrue(locked.mkdir());
        write(new File(locked, "walk.gpx"), "<gpx/>");
        assertTrue(locked.setWritable(false));
        try {
            assertEquals(-1, OffleadNativePlugin.deleteContents(exports));
        } finally {
            assertTrue(locked.setWritable(true));
        }
    }
}

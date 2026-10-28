package app.offlead;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Share delivery (T18, SPEC F7): writes the card PNG to a file the system
 * share sheet ({@code @capacitor/share}) can read, and "Save image" to the
 * phone's Pictures. Files go out through the app's FileProvider
 * ({@code res/xml/file_paths.xml}: the cache dir only). The share sheet itself
 * is the system's, so the app has no Instagram-specific code or Meta App ID.
 *
 * <p>Registered in {@link MainActivity}. The page side is
 * {@code src/lib/platform/share.android.ts}.
 */
@CapacitorPlugin(name = "ShareFiles")
public class ShareFilesPlugin extends Plugin {

    /** Sub-directory of the cache dir that holds the files handed to other apps. */
    static final String SHARE_DIR = "share";
    /** A 1080 x 1920 PNG is a few MB; anything far bigger is a bug, not a card. */
    static final int MAX_BASE64_CHARS = 24 * 1024 * 1024;

    /**
     * Writes {@code data} (base64) to {@code cache/share/<name>} and returns its
     * {@code file://} URI, which {@code @capacitor/share} hands to the share
     * sheet through the app's FileProvider.
     */
    @PluginMethod
    public void writeShareFile(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null || !OffleadNativePlugin.SAFE_NAME.matcher(name).matches()) {
            call.reject("A safe file name and data are required", "INVALID");
            return;
        }
        try {
            File file = new File(freshShareDir(), name);
            writeBase64(file, data);
            JSObject result = new JSObject();
            result.put("uri", Uri.fromFile(file).toString());
            call.resolve(result);
        } catch (IllegalArgumentException e) {
            call.reject("The image data was not valid", "INVALID");
        } catch (IOException e) {
            call.reject("Couldn't write the image", "FAILED");
        }
    }

    /**
     * "Save image": adds the PNG to Pictures/Offlead through MediaStore, which
     * needs no storage permission on Android 10+. Older versions reject with
     * UNSUPPORTED and the page offers the share sheet instead (no
     * WRITE_EXTERNAL_STORAGE in the manifest).
     */
    @PluginMethod
    public void saveImage(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null || !OffleadNativePlugin.SAFE_NAME.matcher(name).matches()) {
            call.reject("A safe file name and data are required", "INVALID");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("Saving to Pictures needs Android 10", "UNSUPPORTED");
            return;
        }
        byte[] bytes;
        try {
            bytes = decode(data);
        } catch (IllegalArgumentException e) {
            call.reject("The image data was not valid", "INVALID");
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
        values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Offlead");
        values.put(MediaStore.Images.Media.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
        if (uri == null) {
            call.reject("Couldn't save the image", "FAILED");
            return;
        }
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new IOException("no output stream");
            out.write(bytes);
        } catch (IOException e) {
            resolver.delete(uri, null, null);
            call.reject("Couldn't save the image", "FAILED");
            return;
        }
        values.clear();
        values.put(MediaStore.Images.Media.IS_PENDING, 0);
        resolver.update(uri, values, null, null);
        JSObject result = new JSObject();
        result.put("uri", uri.toString());
        call.resolve(result);
    }

    /** cache/share, emptied of the last share's files (only plain files, never sub-directories). */
    private File freshShareDir() throws IOException {
        File dir = new File(getContext().getCacheDir(), SHARE_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("can't create " + SHARE_DIR);
        File[] old = dir.listFiles();
        if (old != null) {
            for (File f : old) {
                if (f.isFile()) //noinspection ResultOfMethodCallIgnored
                    f.delete();
            }
        }
        return dir;
    }

    private static void writeBase64(File file, String base64) throws IOException {
        byte[] bytes = decode(base64);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
    }

    /** Decodes base64, with or without a {@code data:...;base64,} prefix. */
    static byte[] decode(String base64) {
        if (base64.length() > MAX_BASE64_CHARS) throw new IllegalArgumentException("too large");
        int comma = base64.startsWith("data:") ? base64.indexOf(',') : -1;
        byte[] bytes = Base64.decode(comma >= 0 ? base64.substring(comma + 1) : base64, Base64.DEFAULT);
        if (bytes.length == 0) throw new IllegalArgumentException("empty");
        return bytes;
    }
}

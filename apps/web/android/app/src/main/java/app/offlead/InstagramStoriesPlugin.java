package app.offlead;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.regex.Pattern;

/**
 * Share delivery (T18, SPEC F7): Instagram Stories, a file for the system
 * share sheet, and "Save image" to the phone's Pictures.
 *
 * <p>Stories fires Meta's {@code com.instagram.share.ADD_TO_STORY} intent with
 * the transparent sticker PNG as a movable sticker over a background: the
 * user's photo, or the card's top and bottom colours. Files go out through
 * the app's FileProvider ({@code res/xml/file_paths.xml}: the cache dir only).
 * The Meta App ID is baked in at build time ({@code BuildConfig.META_APP_ID},
 * see app/build.gradle); without one, or without Instagram, the page falls
 * back to the system share sheet ({@code @capacitor/share}).
 *
 * <p>Registered in {@link MainActivity}. The page side is
 * {@code src/lib/platform/share.android.ts}.
 */
@CapacitorPlugin(name = "InstagramStories")
public class InstagramStoriesPlugin extends Plugin {

    static final String INSTAGRAM_PACKAGE = "com.instagram.android";
    static final String ACTION_ADD_TO_STORY = "com.instagram.share.ADD_TO_STORY";
    /** The App ID extra in Meta's current Sharing to Stories docs. */
    static final String EXTRA_APPLICATION_ID = "com.instagram.platform.extra.APPLICATION_ID";
    /** The App ID extra in Meta's older docs; Instagram still reads it on some versions. */
    static final String EXTRA_SOURCE_APPLICATION = "source_application";
    static final String EXTRA_STICKER = "interactive_asset_uri";
    static final String EXTRA_TOP_COLOR = "top_background_color";
    static final String EXTRA_BOTTOM_COLOR = "bottom_background_color";

    /** Sub-directory of the cache dir that holds the files handed to other apps. */
    static final String SHARE_DIR = "share";
    /** A 1080 x 1920 PNG is a few MB; anything far bigger is a bug, not a card. */
    static final int MAX_BASE64_CHARS = 24 * 1024 * 1024;
    static final Pattern COLOR = Pattern.compile("^#[0-9A-Fa-f]{6}$");

    /** Whether Instagram can take a story, and whether this build has a Meta App ID. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("instagram", instagramInstalled());
        result.put("appIdConfigured", !metaAppId().isEmpty());
        call.resolve(result);
    }

    /**
     * Opens Instagram's story editor. Options: {@code sticker} (base64 PNG),
     * {@code background} (base64 image) with {@code backgroundType}
     * ({@code image/png} or {@code image/jpeg}), {@code topColor} and
     * {@code bottomColor} (#rrggbb, used when there is no background).
     * Rejects with code NO_APP_ID, NO_INSTAGRAM, INVALID or FAILED.
     */
    @PluginMethod
    public void shareToStory(PluginCall call) {
        String appId = metaAppId();
        if (appId.isEmpty()) {
            call.reject("This build has no Meta App ID", "NO_APP_ID");
            return;
        }
        String sticker = call.getString("sticker");
        String background = call.getString("background");
        String backgroundType = "image/jpeg".equals(call.getString("backgroundType")) ? "image/jpeg" : "image/png";
        if (sticker == null && background == null) {
            call.reject("Nothing to share", "INVALID");
            return;
        }
        Activity activity = getActivity();
        try {
            File dir = freshShareDir();
            Intent intent = new Intent(ACTION_ADD_TO_STORY);
            intent.setPackage(INSTAGRAM_PACKAGE);
            // Both documented keys: Instagram versions differ in which one they read.
            intent.putExtra(EXTRA_APPLICATION_ID, appId);
            intent.putExtra(EXTRA_SOURCE_APPLICATION, appId);
            if (background != null) {
                String ext = backgroundType.equals("image/jpeg") ? ".jpg" : ".png";
                Uri bg = writeShared(dir, "background" + ext, background);
                intent.setDataAndType(bg, backgroundType);
            } else {
                intent.setType("image/png");
                String top = call.getString("topColor");
                String bottom = call.getString("bottomColor");
                if (top != null && COLOR.matcher(top).matches()) intent.putExtra(EXTRA_TOP_COLOR, top);
                if (bottom != null && COLOR.matcher(bottom).matches()) intent.putExtra(EXTRA_BOTTOM_COLOR, bottom);
            }
            if (sticker != null) {
                Uri st = writeShared(dir, "sticker.png", sticker);
                intent.putExtra(EXTRA_STICKER, st);
                activity.grantUriPermission(INSTAGRAM_PACKAGE, st, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (activity.getPackageManager().resolveActivity(intent, 0) == null) {
                call.reject("Instagram is not installed", "NO_INSTAGRAM");
                return;
            }
            // For a result, as Meta's sample does: Instagram checks the calling app.
            startActivityForResult(call, intent, "storyResult");
        } catch (IllegalArgumentException e) {
            call.reject("The image data was not valid", "INVALID");
        } catch (IOException | RuntimeException e) {
            call.reject("Couldn't hand the image to Instagram", "FAILED");
        }
    }

    @ActivityCallback
    private void storyResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject out = new JSObject();
        out.put("completed", result.getResultCode() == Activity.RESULT_OK);
        call.resolve(out);
    }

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

    private static String metaAppId() {
        return BuildConfig.META_APP_ID == null ? "" : BuildConfig.META_APP_ID.trim();
    }

    private boolean instagramInstalled() {
        Intent probe = new Intent(ACTION_ADD_TO_STORY);
        probe.setPackage(INSTAGRAM_PACKAGE);
        probe.setType("image/png");
        PackageManager pm = getContext().getPackageManager();
        return pm.resolveActivity(probe, 0) != null;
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

    private Uri writeShared(File dir, String name, String base64) throws IOException {
        File file = new File(dir, name);
        writeBase64(file, base64);
        return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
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

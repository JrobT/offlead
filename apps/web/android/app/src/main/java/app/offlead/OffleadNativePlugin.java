package app.offlead;

import android.Manifest;
import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Small app-local bridge for things the background-geolocation plugin does not
 * cover: the Android 13+ notification permission that the recording
 * notification needs, battery-optimisation status, a native walk journal that
 * keeps working while the WebView is paused, and writing an export file that
 * adb can pull. Registered in {@link MainActivity}.
 */
@CapacitorPlugin(
    name = "OffleadNative",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class OffleadNativePlugin extends Plugin {

    private static final Pattern SAFE_FILE_NAME = Pattern.compile("^[A-Za-z0-9._-]{1,120}$");

    @PluginMethod
    public void notificationPermission(PluginCall call) {
        call.resolve(notificationState());
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve(notificationState());
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        call.resolve(notificationState());
    }

    private JSObject notificationState() {
        JSObject result = new JSObject();
        String state = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            ? PermissionState.GRANTED.toString()
            : getPermissionState("notifications").toString();
        result.put("notifications", state);
        result.put("enabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        return result;
    }

    @PluginMethod
    public void powerStatus(PluginCall call) {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject result = new JSObject();
        result.put("ignoringBatteryOptimizations", pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        result.put("powerSaveMode", pm.isPowerSaveMode());
        result.put("deviceIdleMode", pm.isDeviceIdleMode());
        call.resolve(result);
    }

    // ---- Walk journal --------------------------------------------------------
    // A write-ahead log of track points, one JSON object per line, in the app's
    // private files dir. After ~5 minutes hidden, the WebView stops delivering
    // IndexedDB results to the page, so Dexie can't commit with the screen
    // off; plugin calls still get through, so the page journals here as well
    // and folds the journal back into Dexie when it can (T5 finding).

    private File journalFile(String walkId) {
        return new File(new File(getContext().getFilesDir(), "journal"), walkId + ".jsonl");
    }

    @PluginMethod
    public void journalAppend(PluginCall call) {
        String walkId = call.getString("walkId");
        JSArray points = call.getArray("points");
        if (walkId == null || !SAFE_FILE_NAME.matcher(walkId).matches() || points == null) {
            call.reject("walkId and points are required.");
            return;
        }
        File file = journalFile(walkId);
        File dir = file.getParentFile();
        if (dir != null && !dir.exists() && !dir.mkdirs()) {
            call.reject("Could not create " + dir.getAbsolutePath());
            return;
        }
        StringBuilder lines = new StringBuilder();
        try {
            for (int i = 0; i < points.length(); i++) {
                lines.append(points.getJSONObject(i).toString()).append('\n');
            }
        } catch (JSONException e) {
            call.reject("Points must be objects.", e);
            return;
        }
        try (FileOutputStream out = new FileOutputStream(file, true)) {
            out.write(lines.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (IOException e) {
            call.reject("Could not write the journal.", e);
            return;
        }
        JSObject result = new JSObject();
        result.put("appended", points.length());
        result.put("bytes", file.length());
        call.resolve(result);
    }

    @PluginMethod
    public void journalRead(PluginCall call) {
        String walkId = call.getString("walkId");
        if (walkId == null || !SAFE_FILE_NAME.matcher(walkId).matches()) {
            call.reject("walkId is required.");
            return;
        }
        JSArray points = new JSArray();
        File file = journalFile(walkId);
        if (file.exists()) {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (line.isEmpty()) continue;
                    try {
                        points.put(new JSONObject(line));
                    } catch (JSONException ignored) {
                        // A torn last line after a kill; the rest is still good.
                    }
                }
            } catch (IOException e) {
                call.reject("Could not read the journal.", e);
                return;
            }
        }
        JSObject result = new JSObject();
        result.put("points", points);
        call.resolve(result);
    }

    @PluginMethod
    public void journalClear(PluginCall call) {
        String walkId = call.getString("walkId");
        if (walkId == null || !SAFE_FILE_NAME.matcher(walkId).matches()) {
            call.reject("walkId is required.");
            return;
        }
        File file = journalFile(walkId);
        JSObject result = new JSObject();
        result.put("deleted", !file.exists() || file.delete());
        call.resolve(result);
    }

    /** Writes UTF-8 text to the app's external files dir (exports/), which `adb pull` can read. */
    @PluginMethod
    public void writeTextFile(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || !SAFE_FILE_NAME.matcher(name).matches() || data == null) {
            call.reject("A plain file name and data are required.");
            return;
        }
        File dir = getContext().getExternalFilesDir("exports");
        if (dir == null) {
            dir = new File(getContext().getFilesDir(), "exports");
        }
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("Could not create " + dir.getAbsolutePath());
            return;
        }
        File file = new File(dir, name);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(data.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            call.reject("Could not write " + file.getAbsolutePath(), e);
            return;
        }
        JSObject result = new JSObject();
        result.put("path", file.getAbsolutePath());
        call.resolve(result);
    }
}

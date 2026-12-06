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
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import org.json.JSONException;

/**
 * Small app-local bridge for things the background-geolocation plugin does not
 * cover: the Android 13+ notification permission that the recording
 * notification needs, battery-optimisation status, a native walk journal that
 * keeps working while the WebView is paused, and writing an export file.
 * Registered in {@link MainActivity}.
 */
@CapacitorPlugin(
    name = "OffleadNative",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class OffleadNativePlugin extends Plugin {

    /** File names and walk ids: a leading letter or digit (no ".", ".." or dotfiles), then [A-Za-z0-9._-]. */
    static final Pattern SAFE_NAME = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$");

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

    /** The phone's maker and Android version, for maker-specific battery advice (PowerNotice). */
    @PluginMethod
    public void deviceInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(java.util.Locale.ROOT));
        result.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(result);
    }

    /**
     * Opens a settings screen for recording with the screen off: {@code
     * batterySaver} (Battery saver), or {@code app} (this app's info page,
     * where Battery → Unrestricted keeps a Samsung from putting it to sleep).
     * No special permission: these are plain settings intents.
     */
    @PluginMethod
    public void openPowerSettings(PluginCall call) {
        String target = call.getString("target", "app");
        android.content.Intent intent;
        if ("batterySaver".equals(target)) {
            intent = new android.content.Intent(android.provider.Settings.ACTION_BATTERY_SAVER_SETTINGS);
        } else {
            intent = new android.content.Intent(
                android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                android.net.Uri.fromParts("package", getContext().getPackageName(), null)
            );
        }
        intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("No such settings screen on this device.");
        }
    }

    // ---- Walk journal --------------------------------------------------------
    // A write-ahead log of track points (WalkJournal) in the app's private files
    // dir. About 5 minutes after the screen goes off, the WebView stops
    // delivering IndexedDB results to the page, so Dexie can't commit; plugin
    // calls still get through, so the page journals here as well and folds the
    // journal back into Dexie when it can (T5 finding).

    private File journalFile(String walkId) {
        return new File(new File(getContext().getFilesDir(), "journal"), walkId + ".jsonl");
    }

    /** The walkId argument, or null after rejecting the call. */
    private String walkId(PluginCall call) {
        String walkId = call.getString("walkId");
        if (walkId == null || !SAFE_NAME.matcher(walkId).matches()) {
            call.reject("A plain walkId is required.");
            return null;
        }
        return walkId;
    }

    @PluginMethod
    public void journalAppend(PluginCall call) {
        String walkId = walkId(call);
        if (walkId == null) return;
        JSArray points = call.getArray("points");
        if (points == null) {
            call.reject("points are required.");
            return;
        }
        File file = journalFile(walkId);
        File dir = file.getParentFile();
        if (dir != null && !dir.exists() && !dir.mkdirs()) {
            call.reject("Could not create " + dir.getAbsolutePath());
            return;
        }
        try {
            WalkJournal.append(file, points);
        } catch (IOException | JSONException e) {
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
        String walkId = walkId(call);
        if (walkId == null) return;
        // Optional: only points after this time (the page already has the rest).
        Double afterT = call.getDouble("afterT");
        JSObject result = new JSObject();
        try {
            result.put("points", WalkJournal.read(journalFile(walkId), afterT == null ? Double.NEGATIVE_INFINITY : afterT));
        } catch (IOException e) {
            call.reject("Could not read the journal.", e);
            return;
        }
        call.resolve(result);
    }

    @PluginMethod
    public void journalClear(PluginCall call) {
        String walkId = walkId(call);
        if (walkId == null) return;
        File file = journalFile(walkId);
        JSObject result = new JSObject();
        result.put("deleted", !file.exists() || file.delete());
        call.resolve(result);
    }

    /**
     * Walk ids with a journal on disk (T14 design note 1): the page folds each
     * into its Dexie walk on launch, clears it once that commit is done, and
     * deletes the ones with no walk (orphans).
     */
    @PluginMethod
    public void journalList(PluginCall call) {
        java.io.File dir = new java.io.File(getContext().getFilesDir(), WalkJournal.DIR);
        com.getcapacitor.JSArray ids = new com.getcapacitor.JSArray();
        for (String id : WalkJournal.list(dir, name -> SAFE_NAME.matcher(name).matches())) ids.put(id);
        JSObject result = new JSObject();
        result.put("walkIds", ids);
        call.resolve(result);
    }

    // ---- Export ---------------------------------------------------------------

    /**
     * Writes UTF-8 text to {@code exports/<name>} and returns the absolute path.
     * Debug builds use the external files dir so {@code adb pull} can read it;
     * release builds keep it in the private files dir (location history never
     * leaves the device unless the user shares it).
     */
    @PluginMethod
    public void writeTextFile(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || !SAFE_NAME.matcher(name).matches() || data == null) {
            call.reject("A plain file name and data are required.");
            return;
        }
        File dir = BuildConfig.DEBUG ? getContext().getExternalFilesDir("exports") : null;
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

    // ---- Location settings -----------------------------------------------------
    // Self-contained (fully qualified names, no new imports).

    /** Whether the phone's Location switch is on (the permission is a separate thing). */
    @PluginMethod
    public void locationEnabled(PluginCall call) {
        android.location.LocationManager lm = (android.location.LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        JSObject result = new JSObject();
        result.put("enabled", lm != null && androidx.core.location.LocationManagerCompat.isLocationEnabled(lm));
        call.resolve(result);
    }

    /** Opens the system Location settings, so the user can switch Location on. */
    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        android.content.Intent intent = new android.content.Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("No Location settings screen on this device.");
        }
    }

    // ---- Delete all data -------------------------------------------------------
    // Self-contained (fully qualified names, no new imports). Privacy audit PRIV-04.

    /**
     * What "Delete all data" cannot reach from the page: the WebView's own HTTP
     * cache (responses that can name the areas a walker looked at) and the
     * export files ({@code files/exports}, and the external {@code exports} dir
     * that debug builds write to), and the last shared card in {@code cache/share}
     * (it shows the route's shape). Resolves {@code {cacheCleared, exportsDeleted}};
     * rejects only when something could not be deleted.
     */
    @PluginMethod
    public void clearWebData(PluginCall call) {
        java.io.File external = getContext().getExternalFilesDir(null);
        java.io.File[] exportDirs = {
            new java.io.File(getContext().getFilesDir(), "exports"),
            external == null ? null : new java.io.File(external, "exports"),
            new java.io.File(getContext().getCacheDir(), ShareFilesPlugin.SHARE_DIR),
        };
        getActivity().runOnUiThread(() -> {
            boolean cacheCleared = false;
            try {
                // The cache is per app: this clears it for every WebView, memory and disk.
                getBridge().getWebView().clearCache(true);
                cacheCleared = true;
            } catch (RuntimeException e) {
                // Reported below; the exports are still deleted.
            }
            int deleted = 0;
            boolean exportsCleared = true;
            for (java.io.File dir : exportDirs) {
                int n = deleteContents(dir);
                if (n < 0) exportsCleared = false;
                else deleted += n;
            }
            if (!cacheCleared || !exportsCleared) {
                call.reject(cacheCleared ? "Could not delete every export." : "Could not clear the WebView cache.");
                return;
            }
            JSObject result = new JSObject();
            result.put("cacheCleared", true);
            result.put("exportsDeleted", deleted);
            call.resolve(result);
        });
    }

    /**
     * Deletes everything inside {@code dir} (not {@code dir} itself), depth
     * first, without following symbolic links out of it. Returns the number of
     * files deleted, or -1 if anything could not be deleted. A missing or null
     * dir has nothing to delete (0).
     */
    static int deleteContents(java.io.File dir) {
        if (dir == null || !dir.isDirectory()) return 0;
        java.io.File[] children = dir.listFiles();
        if (children == null) return -1;
        int deleted = 0;
        boolean ok = true;
        for (java.io.File child : children) {
            // A link is deleted itself, never what it points to.
            boolean folder = !java.nio.file.Files.isSymbolicLink(child.toPath()) && child.isDirectory();
            if (folder) {
                int n = deleteContents(child);
                if (n < 0) ok = false;
                else deleted += n;
            }
            if (child.delete()) {
                if (!folder) deleted++;
            } else {
                ok = false;
            }
        }
        return ok ? deleted : -1;
    }

    // ---- Network status ----------------------------------------------------------
    // Self-contained (fully qualified names, no new imports). The WebView's
    // navigator.onLine is always true in the app, so the page asks here instead.
    // "online" needs a validated network: a captive Wi-Fi that has not let the
    // phone through counts as offline.

    private android.net.ConnectivityManager.NetworkCallback networkCallback;
    private boolean lastOnline = true;
    private boolean lastValidated = true;

    /** Online means the default network can reach the internet and Android has validated it. */
    static boolean isOnline(boolean hasInternet, boolean validated) {
        return hasInternet && validated;
    }

    private JSObject networkState(boolean hasInternet, boolean validated) {
        JSObject result = new JSObject();
        result.put("online", isOnline(hasInternet, validated));
        result.put("validated", validated);
        return result;
    }

    private JSObject currentNetwork() {
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        android.net.NetworkCapabilities caps = null;
        if (cm != null) {
            android.net.Network active = cm.getActiveNetwork();
            if (active != null) caps = cm.getNetworkCapabilities(active);
        }
        boolean internet = caps != null && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
        boolean validated = caps != null && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        return networkState(internet, validated);
    }

    @Override
    public void load() {
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        networkCallback = new android.net.ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(android.net.Network network, android.net.NetworkCapabilities caps) {
                publishNetwork(
                    caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET),
                    caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                );
            }

            @Override
            public void onLost(android.net.Network network) {
                publishNetwork(false, false);
            }
        };
        try {
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            networkCallback = null; // networkStatus() still answers on demand
        }
    }

    private synchronized void publishNetwork(boolean hasInternet, boolean validated) {
        boolean online = isOnline(hasInternet, validated);
        if (online == lastOnline && validated == lastValidated) return;
        lastOnline = online;
        lastValidated = validated;
        notifyListeners("networkChange", networkState(hasInternet, validated));
    }

    @Override
    protected void handleOnDestroy() {
        if (networkCallback != null) {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            try {
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            } catch (RuntimeException e) {
                // Already unregistered.
            }
            networkCallback = null;
        }
        super.handleOnDestroy();
    }

    /** Resolves {@code {online, validated}} for the current default network. */
    @PluginMethod
    public void networkStatus(PluginCall call) {
        call.resolve(currentNetwork());
    }

    @PluginMethod
    public void requestReview(PluginCall call) {
        com.google.android.play.core.review.ReviewManager manager =
            com.google.android.play.core.review.ReviewManagerFactory.create(getContext());
        manager.requestReviewFlow().addOnCompleteListener(request -> {
            if (!request.isSuccessful() || getActivity() == null) {
                call.resolve();
                return;
            }
            manager.launchReviewFlow(getActivity(), request.getResult()).addOnCompleteListener(done -> call.resolve());
        });
    }
}

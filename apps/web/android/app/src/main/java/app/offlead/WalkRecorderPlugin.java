package app.offlead;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The page's side of {@link WalkRecorderService} (`WalkRecorder` in
 * src/lib/platform/walkRecorder.ts): start, stop, status, the notification
 * text, a one-off position, and the location permission.
 *
 * <p>Live fixes reach the page as a window event ({@code offleadwalkfix})
 * sent with {@code evaluateJavascript}, not through the plugin bridge: the
 * bridge's WebMessage channel holds messages while Android has the page frozen
 * (about 5 minutes after the screen goes off), but scripts still run, so the
 * page keeps getting fixes for its off-route nudge with the screen off. That
 * is a nicety: correctness rests on the native journal, which the page reads
 * back on resume, so the app no longer needs Capacitor's legacy bridge.
 *
 * <p>Derived from {@code BackgroundGeolocation} in
 * {@code @capacitor-community/background-geolocation} 1.3.1 (MIT,
 * Copyright 2021 James Diacono; the licence is in WalkRecorderService.java).
 */
@CapacitorPlugin(
    name = "WalkRecorder",
    permissions = {
        @Permission(strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }, alias = "location")
    }
)
public class WalkRecorderPlugin extends Plugin implements WalkRecorderService.Listener {

    static final String FIX_EVENT = "offleadwalkfix";
    static final String AVAILABILITY_EVENT = "offleadwalkavailability";
    /** Error codes the page maps to GeoError (geo.android.ts). */
    static final String NOT_AUTHORIZED = "NOT_AUTHORIZED";
    static final String LOCATION_OFF = "LOCATION_OFF";
    static final String TIMEOUT = "TIMEOUT";
    /** With the screen off, live fixes go to the page together at most this often (review S13). */
    static final long SCREEN_OFF_SEND_EVERY_MS = 10_000;

    private final FixBatcher<JSONObject> batcher = new FixBatcher<>(SCREEN_OFF_SEND_EVERY_MS);

    private WalkRecorderService.LocalBinder service;
    private final List<Runnable> waiting = new ArrayList<>();
    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            List<Runnable> ready;
            synchronized (waiting) {
                service = (WalkRecorderService.LocalBinder) binder;
                service.addListener(WalkRecorderPlugin.this);
                ready = new ArrayList<>(waiting);
                waiting.clear();
            }
            for (Runnable run : ready) run.run();
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            synchronized (waiting) {
                service = null;
            }
        }
    };

    @Override
    public void load() {
        super.load();
        getContext().bindService(new Intent(getContext(), WalkRecorderService.class), connection, Context.BIND_AUTO_CREATE);
    }

    @Override
    protected void handleOnDestroy() {
        // The page is going away; a recording carries on without it.
        synchronized (waiting) {
            if (service != null) service.removeListener(this);
            service = null;
            waiting.clear();
        }
        try {
            getContext().unbindService(connection);
        } catch (IllegalArgumentException ignored) {
            // never bound
        }
        super.handleOnDestroy();
    }

    /** Runs once the service is bound (at once, normally; a call made during start-up waits). */
    private void withService(Runnable run) {
        synchronized (waiting) {
            if (service == null) {
                waiting.add(run);
                return;
            }
        }
        run.run();
    }

    private boolean locationGranted() {
        return getPermissionState("location") == PermissionState.GRANTED;
    }

    private static JSObject toJs(JSONObject json) throws JSONException {
        return JSObject.fromJSONObject(json);
    }

    // ---- Recording ------------------------------------------------------------

    /**
     * Starts recording, or re-attaches if this walk is already recording.
     * Options: walkId (optional; journals the walk), background (default true:
     * the foreground service and its notification), title, text (templates;
     * see WalkStats).
     */
    @PluginMethod
    public void start(PluginCall call) {
        String walkId = call.getString("walkId");
        if (walkId != null && !OffleadNativePlugin.SAFE_NAME.matcher(walkId).matches()) {
            call.reject("A plain walkId is required.");
            return;
        }
        if (!locationGranted()) {
            call.reject("Location not allowed.", NOT_AUTHORIZED);
            return;
        }
        if (!WalkRecorderService.locationEnabled(getContext())) {
            call.reject("Location is switched off.", LOCATION_OFF);
            return;
        }
        WalkRecorderService.StartOptions options = new WalkRecorderService.StartOptions();
        options.walkId = walkId;
        options.background = call.getBoolean("background", true);
        options.title = call.getString("title");
        options.text = call.getString("text");
        Long startedAt = call.getLong("startedAt");
        options.startedAt = startedAt != null ? startedAt : 0L;
        withService(() -> {
            try {
                call.resolve(toJs(service.start(options).toJson()));
            } catch (Exception e) {
                call.reject("Couldn't start recording: " + e.getMessage(), "START_FAILED", e);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        withService(() -> {
            try {
                call.resolve(toJs(service.stop().toJson()));
            } catch (Exception e) {
                call.reject("Couldn't stop recording: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void status(PluginCall call) {
        withService(() -> {
            try {
                call.resolve(toJs(service.status().toJson()));
            } catch (Exception e) {
                call.reject("Couldn't read the recorder: " + e.getMessage(), e);
            }
        });
    }

    /** New notification title and text (templates); a no-op when not recording. */
    @PluginMethod
    public void updateNotification(PluginCall call) {
        String title = call.getString("title");
        String text = call.getString("text");
        Long pausedMs = call.getLong("pausedMs");
        Boolean paused = call.getBoolean("paused");
        withService(() -> {
            try {
                service.updateNotification(title, text, pausedMs, paused);
                call.resolve();
            } catch (Exception e) {
                call.reject("Couldn't update the notification: " + e.getMessage(), e);
            }
        });
    }

    // ---- One-off position -------------------------------------------------------

    /** One fresh fix (at most 10 s old), or TIMEOUT after timeoutMs (default 20 s). */
    @PluginMethod
    public void currentPosition(PluginCall call) {
        if (!locationGranted()) {
            call.reject("Location not allowed.", NOT_AUTHORIZED);
            return;
        }
        if (!WalkRecorderService.locationEnabled(getContext())) {
            call.reject("Location is switched off.", LOCATION_OFF);
            return;
        }
        long timeoutMs = call.getLong("timeoutMs", 20_000L);
        CurrentLocationRequest request = new CurrentLocationRequest.Builder()
            .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
            .setMaxUpdateAgeMillis(10_000)
            .setDurationMillis(timeoutMs)
            .build();
        CancellationTokenSource cancel = new CancellationTokenSource();
        try {
            LocationServices.getFusedLocationProviderClient(getContext())
                .getCurrentLocation(request, cancel.getToken())
                .addOnSuccessListener(location -> {
                    if (location == null) {
                        call.reject("No location fix yet.", TIMEOUT);
                        return;
                    }
                    JSObject fix = new JSObject();
                    fix.put("lat", location.getLatitude());
                    fix.put("lng", location.getLongitude());
                    fix.put("t", location.getTime());
                    fix.put("accuracy", location.hasAccuracy() ? location.getAccuracy() : WalkRecorderService.NO_ACCURACY_M);
                    call.resolve(fix);
                })
                .addOnFailureListener(e -> call.reject("Couldn't get a location: " + e.getMessage(), e));
        } catch (SecurityException e) {
            call.reject("Location not allowed.", NOT_AUTHORIZED);
        }
    }

    // ---- Live delivery (recorder thread) ---------------------------------------

    /**
     * Each delivery wakes the WebView's renderer, so with the screen off fixes
     * are sent in batches at most every 10 s (FixBatcher); the page takes a
     * batch as consecutive fixes. The journal has every fix either way.
     */
    @Override
    public void onFix(WalkRecorderService.Fix fix) {
        try {
            if (fix.n == 1) batcher.clear();
            List<JSONObject> batch = batcher.offer(fix.toJson(), screenOn(), SystemClock.elapsedRealtime());
            if (batch == null) return;
            bridge.triggerWindowJSEvent(FIX_EVENT, new JSONObject().put("fixes", new JSONArray(batch)).toString());
        } catch (JSONException ignored) {
            // A fix is plain numbers.
        }
    }

    private boolean screenOn() {
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return power == null || power.isInteractive();
    }

    @Override
    public void onAvailability(boolean available, boolean locationEnabled) {
        try {
            bridge.triggerWindowJSEvent(
                AVAILABILITY_EVENT,
                new JSONObject().put("available", available).put("locationEnabled", locationEnabled).toString()
            );
        } catch (JSONException ignored) {
            // plain booleans
        }
    }
}

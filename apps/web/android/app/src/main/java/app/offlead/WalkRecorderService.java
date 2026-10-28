package app.offlead;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationAvailability;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import java.io.File;
import java.io.IOException;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The walk recorder: a bound and started service, promoted to a foreground
 * service of type "location" when a walk starts (SPEC F5). It runs on the
 * "while in use" grant alone, because the user starts it from the visible app;
 * the app never asks for ACCESS_BACKGROUND_LOCATION.
 *
 * <p>Decision 43: every fix is appended to the walk's journal
 * ({@link WalkJournal}) on this service's own thread the moment it arrives,
 * before anything is handed to the page. So the track survives a frozen
 * WebView (Android freezes the page about 5 minutes after the screen goes
 * off), a dead WebView, and a killed process (each append is a write() that
 * the kernel holds; the file is fsynced at most every {@link #SYNC_EVERY_MS}).
 * The page reads the journal back on resume and folds it into Dexie.
 *
 * <p>The notification shows the walk's time and distance, worked out here
 * ({@link WalkStats}) so it stays current with the screen off.
 *
 * <p>Recording outlives the activity: if the app is swiped away or its
 * activity destroyed, the service keeps recording, and the next page that
 * calls {@code start} with the same walk id re-attaches to it. There is no
 * {@code START_STICKY} restart: a location service restarted from the
 * background gets no location on a "while in use" grant (Android 11+), so
 * after a kill, recovery is "relaunch and fold the journal".
 *
 * <p>Derived from {@code BackgroundGeolocationService} in
 * {@code @capacitor-community/background-geolocation} 1.3.1, rewritten for
 * decision 43: a dedicated location thread, the journal, a live notification
 * and a lifecycle that doesn't end with the activity. Its licence:
 *
 * <pre>
 * Copyright 2021 James Diacono
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 * </pre>
 */
public class WalkRecorderService extends Service {

    static final String TAG = "OffleadWalk";
    static final String CHANNEL_ID = "walk_recording";
    /** The plugin's channel, from builds before T14; deleted on start. */
    private static final String OLD_CHANNEL_ID = "com.equimaps.capacitor_background_geolocation";
    static final int NOTIFICATION_ID = 28351;
    static final long FIX_INTERVAL_MS = 1000;
    /** While the walk is paused: balanced power, one position every 10 s. */
    static final long PAUSED_INTERVAL_MS = 10_000;
    /** A power cut loses at most this much of the journal. A kill loses nothing written. */
    static final long SYNC_EVERY_MS = 5000;
    /** With the screen off nobody reads the notification: refresh it at most this often. */
    static final long SCREEN_OFF_NOTIFY_MS = 60_000;
    /** Stands in for a fix without an accuracy, so every filter drops it. */
    static final double NO_ACCURACY_M = 1_000_000;

    /** Gets every fix and availability change, on the recorder thread. */
    interface Listener {
        void onFix(Fix fix);

        void onAvailability(boolean available, boolean locationEnabled);
    }

    static final class Fix {

        final double lat;
        final double lng;
        final long t;
        final double accuracy;
        /** 1 for the session's first fix, then +1 per fix: a jump means the page missed some. */
        final int n;

        Fix(double lat, double lng, long t, double accuracy, int n) {
            this.lat = lat;
            this.lng = lng;
            this.t = t;
            this.accuracy = accuracy;
            this.n = n;
        }

        JSONObject toJson() throws JSONException {
            JSONObject json = new JSONObject();
            json.put("lat", lat);
            json.put("lng", lng);
            json.put("t", t);
            json.put("accuracy", accuracy);
            json.put("n", n);
            return json;
        }
    }

    static final class StartOptions {

        /** Null records without a journal (the T5 spike); otherwise a plain id (SAFE_NAME). */
        String walkId;
        boolean background = true;
        String title;
        String text;
        /** When the walk began (epoch ms), or 0 to start the clock now / at the journal's first fix. */
        long startedAt;
    }

    static final class Status {

        boolean recording;
        boolean resumed;
        String walkId;
        boolean background;
        long startedAt;
        int fixes;
        double distanceM;
        int journaled;
        boolean journalFailed;

        JSONObject toJson() throws JSONException {
            JSONObject json = new JSONObject();
            json.put("recording", recording);
            json.put("resumed", resumed);
            if (walkId != null) json.put("walkId", walkId);
            json.put("background", background);
            json.put("startedAt", startedAt);
            json.put("fixes", fixes);
            json.put("distanceM", distanceM);
            json.put("journaled", journaled);
            json.put("journalFailed", journalFailed);
            return json;
        }
    }

    /** One recording. Touched only on the recorder thread. */
    private static final class Session {

        String walkId;
        boolean background;
        boolean foreground;
        boolean paused;
        String title;
        String text;
        WalkStats stats;
        WalkJournal.Writer journal;
        boolean journalFailed;
        String shownTitle;
        String shownText;
        long notifiedAt;
    }

    private final LocalBinder binder = new LocalBinder();
    private final Set<Listener> listeners = new CopyOnWriteArraySet<>();
    private HandlerThread thread;
    private Handler handler;
    private FusedLocationProviderClient client;
    private Session session;
    private BroadcastReceiver screenReceiver;

    private final LocationCallback callback = new LocationCallback() {
        @Override
        public void onLocationResult(LocationResult result) {
            // Every location, not just the last: a delayed batch must not lose fixes.
            for (Location location : result.getLocations()) onLocation(location);
        }

        @Override
        public void onLocationAvailability(LocationAvailability availability) {
            boolean available = availability.isLocationAvailable();
            boolean enabled = locationEnabled(WalkRecorderService.this);
            debugLog("availability available=" + available + " enabled=" + enabled);
            for (Listener listener : listeners) listener.onAvailability(available, enabled);
        }
    };

    static File journalDir(Context context) {
        return new File(context.getFilesDir(), WalkJournal.DIR);
    }

    static boolean locationEnabled(Context context) {
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        return lm != null && LocationManagerCompat.isLocationEnabled(lm);
    }

    /** Debug builds only, and never a coordinate (lessons: release builds must not log locations). */
    static void debugLog(String message) {
        if (BuildConfig.DEBUG) Log.i(TAG, "[walk] " + message);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        thread = new HandlerThread("walk-recorder");
        thread.start();
        handler = new Handler(thread.getLooper());
        client = LocationServices.getFusedLocationProviderClient(this);
        createChannel();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    @Override
    public boolean onUnbind(Intent intent) {
        // The page is gone. A recording carries on (the service is started);
        // otherwise nothing holds the service and Android destroys it.
        return true;
    }

    @Override
    public void onRebind(Intent intent) {
        super.onRebind(intent);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Only ever started by itself (see promote); never restarted by the
        // system, which couldn't get location from the background anyway.
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Swiped away from Recents: keep recording. The notification takes
        // the walker back, and the page re-attaches with the same walk id.
        debugLog("task removed; recording=" + (session != null));
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try {
            onRecorderThread(() -> {
                endSession();
                return null;
            });
        } catch (Exception e) {
            debugLog("onDestroy: " + e.getClass().getSimpleName());
        }
        thread.quitSafely();
        super.onDestroy();
    }

    // ---- Requests from the plugin (any thread) -------------------------------

    final class LocalBinder extends Binder {

        Status start(StartOptions options) throws Exception {
            return onRecorderThread(() -> startSession(options));
        }

        Status stop() throws Exception {
            return onRecorderThread(WalkRecorderService.this::endSession);
        }

        Status status() throws Exception {
            return onRecorderThread(() -> statusOf(session, false));
        }

        void updateNotification(String title, String text, Long pausedMs, Boolean paused) throws Exception {
            onRecorderThread(() -> {
                Session s = session;
                if (s == null) return null;
                if (title != null) s.title = title;
                if (text != null) s.text = text;
                if (pausedMs != null) s.stats.setPausedMs(pausedMs);
                if (paused != null && paused != s.paused) {
                    s.paused = paused;
                    s.stats.setPaused(paused);
                    // Nothing recorded while paused is kept: ease the GPS off (N1).
                    requestUpdates(paused);
                }
                showNotification(s, true);
                return null;
            });
        }

        void addListener(Listener listener) {
            listeners.add(listener);
        }

        void removeListener(Listener listener) {
            listeners.remove(listener);
        }
    }

    private <T> T onRecorderThread(Callable<T> task) throws Exception {
        if (Looper.myLooper() == thread.getLooper()) return task.call();
        FutureTask<T> future = new FutureTask<>(task);
        if (!handler.post(future)) throw new IllegalStateException("The recorder has stopped.");
        try {
            return future.get(10, TimeUnit.SECONDS);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw e;
        }
    }

    // ---- The recording (recorder thread) -------------------------------------

    private Status startSession(StartOptions options) throws Exception {
        String title = options.title != null ? options.title : getString(R.string.walk_notification_title);
        String text = options.text != null ? options.text : getString(R.string.walk_notification_text);
        Session current = session;
        if (current != null && options.walkId != null && options.walkId.equals(current.walkId)) {
            // The same walk from a new page (relaunch, reload): carry on.
            current.title = title;
            current.text = text;
            if (options.background && !current.background) {
                current.background = true;
                promote(current);
            }
            showNotification(current, true);
            debugLog("re-attached fixes=" + current.stats.fixes());
            return statusOf(current, true);
        }
        if (current != null) endSession(); // another walk: finish that one; its journal stays

        Session s = new Session();
        s.walkId = options.walkId;
        s.background = options.background;
        s.title = title;
        s.text = text;
        s.stats = new WalkStats(options.startedAt > 0 ? options.startedAt : System.currentTimeMillis());
        if (options.walkId != null) {
            File file = WalkJournal.fileFor(journalDir(this), options.walkId);
            // A journal already on disk is this walk resumed after the app was
            // killed: continue it, and the notification's time and distance too.
            JSONArray earlier = WalkJournal.read(file);
            if (earlier.length() > 0) {
                s.stats = new WalkStats(options.startedAt > 0 ? options.startedAt : earlier.getJSONObject(0).getLong("t"));
                for (int i = 0; i < earlier.length(); i++) {
                    JSONObject p = earlier.getJSONObject(i);
                    s.stats.add(p.getDouble("lat"), p.getDouble("lng"), p.getLong("t"), p.getDouble("accuracy"));
                }
            }
            s.journal = new WalkJournal.Writer(file, SYNC_EVERY_MS, System::currentTimeMillis);
            debugLog("journal opened created=" + s.journal.created() + " earlier=" + earlier.length());
        }
        session = s;
        try {
            if (s.background) promote(s);
            requestUpdates(false);
        } catch (Exception e) {
            endSession();
            throw e;
        }
        if (s.background) registerScreenReceiver();
        debugLog("started background=" + s.background + " journal=" + (s.journal != null));
        return statusOf(s, false);
    }

    /** (Re)starts location updates: full rate normally, balanced power every 10 s while paused. */
    private void requestUpdates(boolean paused) {
        LocationRequest request = paused
            ? new LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, PAUSED_INTERVAL_MS)
                .setMinUpdateDistanceMeters(0)
                .setWaitForAccurateLocation(false)
                .build()
            : new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, FIX_INTERVAL_MS)
                // As the plugin had it (its default: a sixth of the interval), so
                // every GPS fix comes through as it arrives. At the interval itself,
                // the fused provider sends positions on its own clock, extrapolated
                // from the last fix: up to 7 m off the route at corners (T14 run 1).
                .setMinUpdateIntervalMillis(FIX_INTERVAL_MS / 6)
                .setMinUpdateDistanceMeters(0)
                .setWaitForAccurateLocation(false)
                .build();
        // On this service's own looper: fixes never queue behind the UI thread.
        client.requestLocationUpdates(request, callback, thread.getLooper());
    }

    private Status endSession() {
        Session s = session;
        if (s == null) return statusOf(null, false);
        session = null;
        client.removeLocationUpdates(callback);
        unregisterScreenReceiver();
        Status status = statusOf(s, false);
        status.recording = false;
        if (s.journal != null) {
            try {
                s.journal.close();
            } catch (IOException e) {
                debugLog("journal close failed: " + e.getClass().getSimpleName());
            }
        }
        if (s.foreground) ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        // Ends the started state; while the app is open the plugin's binding
        // keeps the service (and its thread) alive for the next walk.
        stopSelf();
        debugLog("stopped fixes=" + status.fixes + " journaled=" + status.journaled);
        return status;
    }

    private Status statusOf(Session s, boolean resumed) {
        Status status = new Status();
        status.resumed = resumed;
        if (s == null) return status;
        status.recording = true;
        status.walkId = s.walkId;
        status.background = s.background;
        status.startedAt = s.stats.startedAt();
        status.fixes = s.stats.fixes();
        status.distanceM = s.stats.distanceM();
        status.journaled = s.journal != null ? s.journal.appended() : 0;
        status.journalFailed = s.journalFailed;
        return status;
    }

    private void onLocation(Location location) {
        Session s = session;
        if (s == null) return;
        double lat = location.getLatitude();
        double lng = location.getLongitude();
        long t = location.getTime();
        double accuracy = location.hasAccuracy() ? location.getAccuracy() : NO_ACCURACY_M;
        if (!WalkJournal.isValid(lat, lng, t, accuracy)) return;
        if (!s.stats.add(lat, lng, t, accuracy)) return; // a repeat of the last fix
        boolean synced = false;
        if (s.journal != null && !s.journalFailed) {
            try {
                synced = s.journal.append(lat, lng, t, accuracy);
            } catch (IOException e) {
                // Keep recording: the page still gets every fix and saves to Dexie while it can.
                s.journalFailed = true;
                debugLog("journal write failed: " + e.getClass().getSimpleName());
            }
        }
        int n = s.stats.fixes();
        if (BuildConfig.DEBUG) {
            debugLog(
                "journal points=" + (s.journal != null ? s.journal.appended() : 0) +
                " n=" + n +
                " lagMs=" + (System.currentTimeMillis() - t) +
                " sync=" + (synced ? 1 : 0) +
                " screen=" + (isInteractive() ? "on" : "off")
            );
        }
        showNotification(s, false);
        Fix fix = new Fix(lat, lng, t, accuracy, n);
        for (Listener listener : listeners) listener.onFix(fix);
    }

    // ---- Notification -------------------------------------------------------

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            getString(R.string.walk_notification_channel),
            // Default, not low: low files it under "Silent", away from the walk. No sound or vibration.
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setShowBadge(false);
        channel.enableLights(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
        manager.deleteNotificationChannel(OLD_CHANNEL_ID);
    }

    private Notification buildNotification(Session s, long now) {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_offlead)
            .setColor(ContextCompat.getColor(this, R.color.ol_notification))
            .setContentTitle(s.shownTitle)
            .setContentText(s.shownText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            // Show it at once: Android otherwise holds back a new FGS notification for up to 10 s.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            builder.setContentIntent(
                PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            );
        }
        return builder.build();
    }

    /** Becomes a foreground service with the walk's notification. */
    private void promote(Session s) {
        long now = System.currentTimeMillis();
        s.shownTitle = s.stats.expand(s.title, now);
        s.shownText = s.stats.expand(s.text, now);
        s.notifiedAt = now;
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        // Started as well as bound, so the recording outlives the page.
        ContextCompat.startForegroundService(this, new Intent(this, WalkRecorderService.class));
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(s, now), type);
        s.foreground = true;
    }

    /**
     * Refreshes the notification when its text has changed: on a new tenth
     * of a kilometre or a new minute. With the screen off, at most once a
     * minute (it catches up when the screen comes on).
     */
    private void showNotification(Session s, boolean force) {
        if (!s.foreground) return;
        long now = System.currentTimeMillis();
        String title = s.stats.expand(s.title, now);
        String text = s.stats.expand(s.text, now);
        if (!force) {
            if (title.equals(s.shownTitle) && text.equals(s.shownText)) return;
            if (!isInteractive() && now - s.notifiedAt < SCREEN_OFF_NOTIFY_MS) return;
        }
        s.shownTitle = title;
        s.shownText = text;
        s.notifiedAt = now;
        try {
            getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, buildNotification(s, now));
        } catch (SecurityException e) {
            debugLog("notification refused: " + e.getClass().getSimpleName());
        }
    }

    private boolean isInteractive() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return pm == null || pm.isInteractive();
    }

    private void registerScreenReceiver() {
        if (screenReceiver != null) return;
        screenReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                Session s = session;
                if (s != null) showNotification(s, true);
            }
        };
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            new IntentFilter(Intent.ACTION_SCREEN_ON),
            null,
            handler,
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    private void unregisterScreenReceiver() {
        if (screenReceiver == null) return;
        try {
            unregisterReceiver(screenReceiver);
        } catch (IllegalArgumentException ignored) {
            // already gone
        }
        screenReceiver = null;
    }
}

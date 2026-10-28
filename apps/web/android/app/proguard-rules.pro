# R8 rules for the release build (T31 turned R8 on; T28 checked it with a signed
# release build and made the keeps explicit). Libraries ship their own
# consumer rules, which already cover most of this; the rules below say it
# again for the parts the app relies on by name, so an upgrade of a library
# can't quietly drop them. Details: docs/play-release.md, "R8".

# --- Capacitor plugins -------------------------------------------------------
# The WebView bridge finds plugins and their @PluginMethod methods by
# reflection, by the names the page uses ("WalkRecorder", "OffleadNative",
# "ShareFiles"). The plugin classes keep their names and members.
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.PluginMethod public <methods>;
}
# The bridge reads these annotations at run time (PluginHandle, getPermissionStates).
# Capacitor's own rules keep the annotated classes but not the annotation
# types, and R8 then strips @CapacitorPlugin from the plugin class: the page's
# first WalkRecorder.checkPermissions() logs "missing @CapacitorPlugin
# annotation for plugin WalkRecorder" and fails, so "Use my location" never
# works in a release build (found in the T28 smoke test on an emulator).
-keep class com.getcapacitor.annotation.** { *; }
-keep @interface com.getcapacitor.PluginMethod { *; }
-keepattributes *Annotation*, InnerClasses, EnclosingMethod, Signature, Exceptions
# window.androidBridge.postMessage is a @JavascriptInterface method.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# --- The app's own plugins and service --------------------------------------
# Registered by class in MainActivity and declared in the manifest. The
# plugins are covered by the first rule; the service is started by name (its
# intent comes from the plugin) and bound through LocalBinder.
-keep class app.offlead.MainActivity { *; }
-keep class app.offlead.WalkRecorderService { *; }
-keep class app.offlead.WalkRecorderService$LocalBinder { *; }

# --- Sentry (crash reports, off until a DSN is set at build time) ------------
# The SDK ships its own rules; its Capacitor plugin loads SentryAndroid and
# builds its options from JS maps. Keep the plugin package whole so a crash
# report never fails to start the native side.
-keep class io.sentry.capacitor.** { *; }
-keep class io.sentry.android.core.SentryAndroidOptions { *; }

# --- Readable stack traces ---------------------------------------------------
# Keep line numbers; hide the real source file names. Play and Sentry use
# mapping.txt (bundled in the .aab) to turn a trace back into source.
-keepattributes SourceFile, LineNumberTable
-renamesourcefileattribute SourceFile

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.offlead',
  appName: 'Offlead',
  webDir: 'dist',
  // Capacitor's default ('debug') prints every plugin call and result to logcat in debug
  // builds, including WalkRecorder.currentPosition's lat/lng (privacy audit PRIV-10).
  // Set 'debug' on your own machine when you need the bridge log, and don't commit it.
  loggingBehavior: 'none',
  plugins: {
    SystemBars: {
      // Off on purpose: MainActivity draws edge-to-edge and passes the insets
      // to the page itself (the same way on every WebView version), and the
      // page sets the bar icon colours from the resolved theme with
      // SystemBars.setStyle (src/lib/platform/themeChrome.ts).
      insetsHandling: 'disable',
    },
  },
};

export default config;

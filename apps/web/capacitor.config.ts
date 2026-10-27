import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.offlead',
  appName: 'Offlead',
  webDir: 'dist',
  plugins: {
    SystemBars: {
      // Off on purpose: MainActivity draws edge-to-edge and passes the insets
      // to the page itself (the same way on every WebView version), and the
      // page sets the bar icon colours from the resolved theme with
      // SystemBars.setStyle (src/lib/platform/themeChrome.ts).
      insetsHandling: 'disable',
    },
  },
  android: {
    // Required by @capacitor-community/background-geolocation: the modern
    // WebMessage bridge stops delivering location callbacks to the WebView
    // after ~5 minutes in the background (plugin issue #89). The legacy
    // bridge uses evaluateJavascript, which keeps working with the screen off.
    useLegacyBridge: true,
  },
};

export default config;

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.offlead',
  appName: 'Offlead',
  webDir: 'dist',
  android: {
    // Required by @capacitor-community/background-geolocation: the modern
    // WebMessage bridge stops delivering location callbacks to the WebView
    // after ~5 minutes in the background (plugin issue #89). The legacy
    // bridge uses evaluateJavascript, which keeps working with the screen off.
    useLegacyBridge: true,
  },
};

export default config;

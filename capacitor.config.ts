import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'co.za.kauafragrances.admin',
  appName: 'Kaua Tracker',
  webDir: 'dist/perfume-app/browser',
  plugins: {
    // Over-the-air updates, self-hosted (src/app/updater.service.ts, scripts/release-update.mjs).
    // Nothing talks to Capgo's cloud: no auto-update server, no stats, no channels.
    CapacitorUpdater: {
      autoUpdate: false,
      updateUrl: '',
      statsUrl: '',
      channelUrl: '',
      // A new bundle must call notifyAppReady() within 15 s of starting, or it is rolled back.
      appReadyTimeout: 15000,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
      // Installing a newer APK drops any older downloaded bundle and uses the APK's own screens.
      resetWhenUpdate: true,
      shakeMenu: false,
    },
  },
};

export default config;

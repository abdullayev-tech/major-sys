import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'tech.abdullayev.majorsys',
  appName: 'Major 00–99',
  webDir: 'dist',
  android: { backgroundColor: '#0b5d6e' },
  plugins: {
    SystemBars: { insetsHandling: 'css', initialViewportFitValueHint: 'cover' },
    LocalNotifications: { smallIcon: 'ic_stat_notify', iconColor: '#f5b83d' },
  },
};

export default config;

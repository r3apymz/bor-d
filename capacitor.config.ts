import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.bord.personal',
  appName: 'Bor/d',
  webDir: 'dist',
  backgroundColor: '#090909',
  android: { allowMixedContent: false },
  server: { androidScheme: 'https' }, // app origin https://localhost (allowed by the Worker's CORS list)
  plugins: {
    LocalNotifications: { iconColor: '#E53935' },
  },
};

export default config;

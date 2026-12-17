import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Bor/d ships only inside the Windows (Tauri) and Android (Capacitor) apps — no hosted website,
// so there is no PWA/service worker: assets are bundled into each app and work offline.
export default defineConfig({
  base: './',
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: ['es2021', 'chrome105'], chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The UI is built into dist/ui and served by the daemon.
// For `npm run dev:ui`, API calls are proxied to a daemon running on the default port.
export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react()],
  build: { outDir: '../dist/ui', emptyOutDir: true },
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:47321', changeOrigin: true },
    },
  },
});

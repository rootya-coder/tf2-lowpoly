import { defineConfig } from 'vite';

// GitHub Pages serves this repo from /tf2-lowpoly/, so build with relative asset
// URLs. The site is a single HTML entry; online rooms use public MQTT relays.
export default defineConfig({
  base: './',
  server: { host: '0.0.0.0' },
  preview: { host: '0.0.0.0' },
  build: {
    outDir: 'dist',
    target: 'es2020',
    chunkSizeWarningLimit: 2000,
  },
});

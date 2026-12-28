import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  resolve: { alias: { '@zuii/i18n': fileURLToPath(new URL('./src/i18n', import.meta.url)), '@zuii/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)) } },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } },
  build: { chunkSizeWarningLimit: 700 },
  // Every element goes through src/i18n, which swaps in the chosen language.
  plugins: [react({ jsxImportSource: '@zuii/i18n' }), tailwindcss(), VitePWA({
    registerType: 'autoUpdate',
    manifest: {
      name: 'ZUII', short_name: 'ZUII', description: 'Motorcycle journey planner and ride companion', theme_color: '#0c0a09', background_color: '#0c0a09', display: 'standalone', start_url: '/',
      icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
    workbox: {
      importScripts: ['/push.js'],
      navigateFallback: '/index.html', navigateFallbackDenylist: [/^\/api/], globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      // API responses are never cached: the paid package is the offline copy. Map tiles are not cached either (tile provider policy).
      runtimeCaching: [{ urlPattern: /^https:\/\/(upload|thumb)\.wikimedia\.org\//, handler: 'CacheFirst', options: { cacheName: 'photos', expiration: { maxEntries: 80, maxAgeSeconds: 2592000 }, cacheableResponse: { statuses: [0, 200] } } }],
    },
  })],
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'DeAl',
        short_name: 'DeAl',
        description:
          'Private, local-first finance tracking with optional cloud sync, on-device receipt OCR, budgets, loans and reports.',
        lang: 'en',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f4f6f4',
        theme_color: '#12594e',
        categories: ['finance', 'productivity'],
        shortcuts: [
          { name: 'Add transaction', short_name: 'Add', description: 'Open your transaction list', url: '/transactions' },
          { name: 'Scan receipt', short_name: 'Scan', description: 'Scan a receipt on this device', url: '/receipts' },
          { name: 'AI receipt scanner', short_name: 'AI scan', description: 'Detect and read a receipt in the browser', url: '/scanner' },
          { name: 'Reports', short_name: 'Reports', description: 'Open reports and analysis', url: '/reports' },
        ],
        share_target: {
          action: '/share-target',
          method: 'GET',
          enctype: 'application/x-www-form-urlencoded',
          params: { title: 'title', text: 'text', url: 'url' },
        },
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: [
          '**/*.{js,css,html,ico,png,svg,woff2,traineddata}',
          '**/*.wasm.js',
          'models/**/*.{json,bin,md}',
        ],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/api\.frankfurter\.(app|dev)\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'exchange-rates',
              networkTimeoutSeconds: 6,
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});

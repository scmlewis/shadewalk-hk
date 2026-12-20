import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: {
    proxy: {
      '/api/search': {
        target: 'https://www.als.gov.hk',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/search/, '/lookup'),
        headers: { Accept: 'application/json' },
      },
      '/api/weather': {
        target: 'https://data.weather.gov.hk',
        changeOrigin: true,
        rewrite: () =>
          '/weatherAPI/opendata/weather.php?dataType=rhrread&lang=en',
      },
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          icons: ['lucide-react'],
          maplibre: ['maplibre-gl'],
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'data/tiles/manifest.json'],
      manifest: {
        name: 'HK ShadeWalk — Covered Walking Routes',
        short_name: 'ShadeWalk HK',
        description:
          'Compare fastest vs. most air-conditioned and shaded walking routes across all of Hong Kong.',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg}'],
        globIgnores: ['**/data/**'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/data\/hk-pois\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'hk-shadewalk-pois-v1',
              expiration: {
                maxEntries: 2,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
            },
          },
          {
            urlPattern: /\/data\/tiles\/.*\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'hk-shadewalk-tiles-v1',
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
            },
          },
        ],
      },
    }),
  ],
});

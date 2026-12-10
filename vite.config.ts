import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'
import pkg from './package.json' with { type: 'json' }

// The app is served from the root of https://workshop.goldlakerobotics.com.
const base = '/'

// The account service. A production build uses the real one unless API_ORIGIN says otherwise; `npm run dev` has no accounts
// unless API_ORIGIN is set, so working on the app never talks to the real service by accident.
const PRODUCTION_API = 'https://api.goldlakerobotics.com'

export default defineConfig(({ command }) => ({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __API_ORIGIN__: JSON.stringify(process.env.API_ORIGIN ?? (command === 'build' ? PRODUCTION_API : '')),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        id: base,
        name: 'Golden Workshop',
        short_name: 'Workshop',
        description: 'Combat robot engineering and management by Gold Lake Robotics.',
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#151412',
        theme_color: '#1c1b19',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        cacheId: 'golden-workshop',
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
        cleanupOutdatedCaches: true,
        // The WebP encoder is fetched only by browsers that need it, then kept for offline use.
        runtimeCaching: [{ urlPattern: /\.wasm$/, handler: 'CacheFirst', options: { cacheName: 'golden-workshop-wasm' } }],
      },
    }),
  ],
  // The database tests start real databases, which is slower than the rest.
  test: { environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}'], testTimeout: 30_000, hookTimeout: 120_000 },
}))

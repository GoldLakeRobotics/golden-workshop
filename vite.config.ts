import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'
import pkg from './package.json' with { type: 'json' }

// The one place the GitHub Pages subpath is set. CI passes the repository name.
const base = process.env.BASE_PATH ?? '/golden-workshop/'

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Set only on the old GitHub Pages build while people move to the new address.
    __MOVED_TO__: JSON.stringify(process.env.NEW_APP_ORIGIN ?? ''),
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
        // The origin is shared with other GitHub Pages sites, so name the caches.
        cacheId: 'golden-workshop',
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: { environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}'] },
})

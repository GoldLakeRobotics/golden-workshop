import { defineConfig, devices } from '@playwright/test'

const base = process.env.BASE_PATH ?? '/golden-workshop/'

// Tests run against the production build, served under the GitHub Pages subpath. Build first.
export default defineConfig({
  testDir: 'e2e',
  // The update test rewrites dist/sw.js, so tests must not run side by side.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: `http://localhost:4173${base}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: `http://localhost:4173${base}`,
    reuseExistingServer: false,
  },
})

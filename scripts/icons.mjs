// Renders public/favicon.svg to the PNG icons. Run after changing the mark: npm run icons
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const svg = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage()
// [file, size, share of the canvas used by the mark]; full-bleed icons keep the mark in the safe zone.
for (const [file, size, scale] of [
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['icon-maskable-512.png', 512, 0.8],
  ['apple-touch-icon.png', 180, 0.9],
]) {
  const art = scale < 1 ? svg.replace('rx="12"', 'rx="0"') : svg
  const background = scale < 1 ? '#1c1b19' : 'transparent'
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<style>body{margin:0;background:${background};display:grid;place-items:center;height:${size}px}svg{width:${size * scale}px;height:${size * scale}px}</style>${art}`,
  )
  await page.screenshot({ path: `public/${file}`, omitBackground: true })
}
await browser.close()

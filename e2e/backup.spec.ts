import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
// @ts-expect-error a plain script with no type declarations
import { buildHeaders } from '../scripts/headers.mjs'

// wipe() opens the manifest as a plain page; a service worker would answer with the app.
test.use({ locale: 'en-GB', acceptDownloads: true, serviceWorkers: 'block' })

const dialog = (page: Page) => page.getByRole('dialog')
const chooser = (page: Page) => page.getByLabel('Restore from a backup')
const asFile = (body: string, name = 'x.gworkshop') => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) })

/** A large noisy PNG made in the page, so resizing and compression have real work to do. */
async function photo(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 2400, height: 1800 })
    const context = canvas.getContext('2d')!
    for (let x = 0; x < 2400; x += 8)
      for (let y = 0; y < 1800; y += 8) {
        context.fillStyle = `hsl(${(x * 7 + y * 13) % 360} 70% ${30 + ((x * y) % 40)}%)`
        context.fillRect(x, y, 8, 8)
      }
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  return { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') }
}

async function setUp(page: Page) {
  await page.goto('./')
  await page.getByRole('button', { name: 'New robot' }).click()
  await dialog(page).getByLabel('Name').fill('Archivist')
  await dialog(page).getByRole('button', { name: 'Create' }).click()
  await page.getByRole('link', { name: 'Notes' }).click()
  await page.getByLabel('Notes').fill('Spare belts in the red box. Ünïcode ✓')
  await page.getByRole('button', { name: 'Image' }).click()
  await dialog(page).getByLabel('Choose an image').setInputFiles(await photo(page))
  // The result is shown before anything is stored.
  await expect(dialog(page).getByRole('img', { name: 'Preview of the new cover' })).toBeVisible()
  await expect(dialog(page).getByText(/Preview: 1600 × 1200 pixels, \d+ KB/)).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Save image' }).click()
  await expect(dialog(page).getByRole('img', { name: 'Cover of Archivist' })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Done' }).click()
}

async function download(page: Page) {
  // On a phone the link is in the menu, so callers go to Settings themselves.
  if (page.viewportSize()!.width >= 768) await page.getByRole('link', { name: 'Settings' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()])
  expect(file.suggestedFilename()).toMatch(/^golden-workshop-backup-\d{4}-\d{2}-\d{2}-\d{4}\.gworkshop$/)
  return readFileSync(await file.path(), 'utf8')
}

/** Empties IndexedDB and localStorage, as clearing site data would. */
async function wipe(page: Page) {
  await page.goto('./manifest.webmanifest')
  await page.evaluate(async () => {
    localStorage.clear()
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase('golden-workshop')
      request.onsuccess = resolve
      request.onerror = reject
    })
  })
  await page.goto('./')
  await expect(page.getByText('No robots yet')).toBeVisible()
}

test('makes WebP even where the browser cannot encode it itself, under the live security policy', async ({ page }) => {
  // The preview server sends no headers, so add the ones the host sends: the encoder must work under them.
  const csp = /Content-Security-Policy: (.*)/.exec(buildHeaders('https://api.goldlakerobotics.com'))![1]!
  await page.route('http://localhost:4173/', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } })
  })
  const refused: string[] = []
  page.on('console', (m) => m.text().includes('Content Security Policy') && refused.push(m.text()))
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      original.call(this, callback, type === 'image/webp' ? 'image/png' : type, quality)
    }
  })
  await setUp(page)
  const stored = JSON.parse(await download(page)).data.images[0]
  const bytes = Buffer.from(stored.data, 'base64')
  expect(stored.type).toBe('image/webp')
  expect(bytes.subarray(8, 12).toString()).toBe('WEBP')
  expect(bytes.byteLength).toBeLessThanOrEqual(500 * 1024)
  expect(refused).toEqual([])
})

test('resizes a cover image', async ({ page }) => {
  await setUp(page)
  await page.getByRole('link', { name: 'Overview' }).click()
  const cover = page.getByRole('img', { name: 'Cover of Archivist' })
  await expect(cover).toHaveAttribute('width', /^\d+$/)
  expect(Number(await cover.getAttribute('width'))).toBeLessThanOrEqual(1600)
  await expect.poll(() => cover.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  const stored = JSON.parse(await download(page)).data.images
  expect(stored).toHaveLength(1)
  expect(stored[0].type).toBe('image/webp')
  expect(Buffer.from(stored[0].data, 'base64').byteLength).toBeLessThanOrEqual(500 * 1024)
  await page.getByRole('link', { name: 'Robots' }).click()
  await page.getByRole('link', { name: 'Archivist' }).click()
  await page.getByRole('button', { name: 'Image' }).click()
  await dialog(page).getByLabel('Replace image').setInputFiles(asFile('not a picture', 'a.png'))
  await expect(dialog(page).getByRole('alert')).toContainText('not an image')
  await dialog(page).getByRole('button', { name: 'Remove image' }).click()
  await dialog(page).getByRole('button', { name: 'Yes, remove it' }).click()
  await expect(dialog(page).getByLabel('Choose an image')).toBeVisible()
})

test('backs up, survives a wipe and restores everything', async ({ page }) => {
  await setUp(page)
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('combobox', { name: 'Robot weight' }).selectOption('lb')
  await page.getByLabel('Dark').check()
  await expect(page.getByText('Last backup: never')).toBeVisible()
  const original = await download(page)
  await expect(page.getByText(/Last backup: .*\(today\)/)).toBeVisible()

  await wipe(page)
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.getByRole('link', { name: 'Settings' }).click()
  await chooser(page).setInputFiles(asFile(original))
  await expect(dialog(page)).toContainText('1 robot, 1 cover image')
  await expect(dialog(page)).toContainText('replaces everything here: 0 robots')
  await dialog(page).getByRole('button', { name: 'Replace my workspace' }).click()
  await expect(page.getByText('Workspace restored.')).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByRole('combobox', { name: 'Robot weight' })).toHaveValue('lb')

  const again = await download(page)
  expect(JSON.parse(again).data).toEqual(JSON.parse(original).data)

  await page.getByRole('link', { name: 'Robots' }).click()
  await page.getByRole('link', { name: 'Archivist' }).click()
  await expect(page.getByRole('img', { name: 'Cover of Archivist' })).toBeVisible()
  await page.getByRole('link', { name: 'Notes' }).click()
  await expect(page.getByLabel('Notes')).toHaveValue('Spare belts in the red box. Ünïcode ✓')
})

test('previews, can be cancelled, and keeps a safety copy that restores', async ({ page }) => {
  await setUp(page)
  const original = await download(page)
  await page.getByRole('link', { name: 'Robots' }).click()
  await page.getByRole('button', { name: 'Duplicate Archivist' }).click()
  await page.getByRole('link', { name: 'Settings' }).click()

  await chooser(page).setInputFiles(asFile(original))
  await expect(dialog(page)).toContainText('replaces everything here: 2 robots')
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    dialog(page).getByRole('button', { name: 'Download current workspace first' }).click(),
  ])
  expect(JSON.parse(readFileSync(await saved.path(), 'utf8')).data.robots).toHaveLength(2)
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText(/Safety copies/)).toHaveCount(0)

  await chooser(page).setInputFiles(asFile(original))
  await dialog(page).getByRole('button', { name: 'Replace my workspace' }).click()
  await page.getByText('Safety copies (1)').click()
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog(page)).toContainText('2 robots')
  await dialog(page).getByRole('button', { name: 'Replace my workspace' }).click()
  await page.getByRole('link', { name: 'Robots' }).click()
  await expect(page.getByRole('link', { name: 'Archivist (copy)' })).toBeVisible()
})

test('rejects bad files without changing anything', async ({ page }) => {
  await setUp(page)
  const good = await download(page)
  const newer = JSON.stringify({ ...JSON.parse(good), formatVersion: 99 })
  for (const [body, message] of [
    ['garbage', 'damaged'],
    [good.slice(0, 200), 'damaged'],
    ['{"hello":1}', 'not a Golden Workshop'],
    [newer, 'newer version'],
  ] as const) {
    await chooser(page).setInputFiles(asFile(body))
    await expect(page.getByRole('alert')).toContainText(message)
    await expect(page.getByRole('alert')).toContainText('Nothing was changed')
    await expect(dialog(page)).toHaveCount(0)
  }
  await page.getByRole('link', { name: 'Robots' }).click()
  await expect(page.getByRole('link', { name: 'Archivist' })).toBeVisible()
})

test('reminds about backups and stops after one', async ({ page }) => {
  await setUp(page)
  await page.getByRole('link', { name: '← Robots' }).click()
  const reminder = page.getByRole('region', { name: 'Backup reminder' })
  await expect(reminder).toContainText('not backed up yet')
  await Promise.all([page.waitForEvent('download'), reminder.getByRole('button', { name: 'Download backup' }).click()])
  await expect(reminder).toHaveCount(0)
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`backup screens fit a phone and pass accessibility checks (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 375, height: 700 })
    await setUp(page)
    const check = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    await page.getByRole('button', { name: 'Image' }).click()
    await check()
    await dialog(page).getByRole('button', { name: 'Done' }).click()
    await page.getByRole('link', { name: '← Robots' }).click()
    await expect(page.getByRole('region', { name: 'Backup reminder' })).toBeVisible()
    await check()
    await page.goto('./#/settings')
    const original = await download(page)
    await check()
    await chooser(page).setInputFiles(asFile(original))
    await expect(dialog(page)).toBeVisible()
    await check()
  })
}

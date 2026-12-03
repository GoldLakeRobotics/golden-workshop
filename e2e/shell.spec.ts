import { readFileSync, writeFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const ROUTES = [
  { hash: '', heading: 'Golden Workshop' },
  { hash: '#/settings', heading: 'Settings' },
  { hash: '#/nope', heading: 'Page not found' },
]

/** Collects console errors, failed responses and requests to other hosts. */
function watch(page: Page) {
  const problems: string[] = []
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol.startsWith('http') && url.hostname !== 'localhost') problems.push(`external ${r.url()}`)
  })
  return problems
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

/** Waits until the service worker is active and has taken control of the page. */
async function serviceWorkerReady(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}

for (const { hash, heading: name } of ROUTES) {
  test(`opens and refreshes ${hash || '/'} directly`, async ({ page }) => {
    const problems = watch(page)
    await page.goto(`./${hash}`)
    await expect(heading(page, name)).toBeVisible()
    await page.reload()
    await expect(heading(page, name)).toBeVisible()
    expect(problems).toEqual([])
  })
}

test('navigates and keeps the chosen theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('./')
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click()
  await expect(heading(page, 'Settings')).toBeVisible()
  await page.getByLabel('Dark').check()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByLabel('System').check()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('skip button moves focus without changing the route', async ({ page }) => {
  await page.goto('./#/settings')
  await expect(heading(page, 'Settings')).toBeVisible()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
  await expect(heading(page, 'Settings')).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility violations in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    for (const { hash, heading: name } of ROUTES) {
      await page.goto(`./${hash}`)
      await expect(heading(page, name)).toBeVisible()
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations).toEqual([])
    }
  })
}

test('works at 375px with a menu drawer', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await page.goto('./')
  await page.getByRole('button', { name: 'Open menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu).toBeVisible()
  await menu.getByRole('link', { name: 'Settings' }).click()
  await expect(menu).toBeHidden()
  await expect(heading(page, 'Settings')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('is installable under the subpath', async ({ page, request, baseURL }) => {
  await page.goto('./')
  const href = await page.locator('link[rel=manifest]').getAttribute('href')
  const manifestUrl = new URL(href!, baseURL)
  const manifest = await (await request.get(manifestUrl.href)).json()
  const path = new URL(baseURL!).pathname
  expect(manifest.start_url).toBe(path)
  expect(manifest.scope).toBe(path)
  for (const icon of manifest.icons) expect((await request.get(new URL(icon.src, manifestUrl).href)).ok()).toBe(true)
})

test('loads offline after the first visit', async ({ page, context }) => {
  await page.goto('./')
  await serviceWorkerReady(page)
  await context.setOffline(true)
  const problems = watch(page)
  for (const { hash, heading: name } of ROUTES) {
    await page.goto(`./${hash}`)
    await page.reload()
    await expect(heading(page, name)).toBeVisible()
  }
  expect(problems).toEqual([])
})

test('offers an update and waits for the user', async ({ page }) => {
  const file = 'dist/sw.js'
  const original = readFileSync(file, 'utf8')
  try {
    await page.goto('./')
    await serviceWorkerReady(page)
    await page.evaluate(() => Object.assign(window, { notReloaded: true }))
    writeFileSync(file, `${original}\n// new build`)
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update())
    await expect(page.getByText('A new version is available.')).toBeVisible()
    expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true)
    const reloaded = page.waitForEvent('load')
    await page.getByRole('button', { name: 'Update and reload' }).click()
    await reloaded
    await expect(heading(page, 'Golden Workshop')).toBeVisible()
    await expect(page.getByText('A new version is available.')).toBeHidden()
  } finally {
    writeFileSync(file, original)
  }
})

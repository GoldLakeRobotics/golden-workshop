import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { chromium, expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-GB' })

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const dialog = (page: Page) => page.getByRole('dialog')

async function create(page: Page, name: string) {
  await page.getByRole('button', { name: 'New robot' }).click()
  await dialog(page).getByLabel('Name').fill(name)
  await dialog(page).getByRole('button', { name: 'Create' }).click()
  await expect(heading(page, name)).toBeVisible()
}

test('creates, edits and keeps a robot', async ({ page }) => {
  await page.goto('./')
  await create(page, 'Crusher')
  await expect(page.getByText('1.361 kg')).toBeVisible()

  await page.getByRole('button', { name: 'Edit' }).click()
  const form = dialog(page)
  // Switching units only re-displays the value.
  await form.getByLabel('Weight limit unit').selectOption('lb')
  await expect(form.getByLabel('Weight limit', { exact: true })).toHaveValue('3')
  await form.getByLabel('Weight limit', { exact: true }).fill('3.5')
  await form.getByLabel('Budget').fill('250.50')
  await form.getByLabel('Status').selectOption('building')
  await form.getByLabel('CAD link').fill('javascript:alert(1)')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByRole('alert')).toContainText('http')
  await form.getByLabel('CAD link').fill('https://example.com/cad')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)

  await page.reload()
  await expect(page.getByText('1.588 kg')).toBeVisible()
  await expect(page.getByText('£250.50')).toBeVisible()
  await expect(page.getByText('Building')).toBeVisible()
  await expect(page.getByRole('link', { name: 'https://example.com/cad' })).toBeVisible()
})

test('saves notes when leaving straight away', async ({ page }) => {
  await page.goto('./')
  await create(page, 'Scribe')
  await page.getByRole('link', { name: 'Notes' }).click()
  await page.getByLabel('Notes').fill('Check the belt')
  await page.getByRole('link', { name: 'Overview' }).click()
  await page.getByRole('link', { name: 'Notes' }).click()
  await expect(page.getByLabel('Notes')).toHaveValue('Check the belt')
  await page.getByLabel('Notes').fill('Check the belt twice')
  await expect(page.getByText('Saved on this device')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Notes')).toHaveValue('Check the belt twice')
})

test('duplicates, archives, trashes, restores and deletes', async ({ page }) => {
  await page.goto('./')
  await create(page, 'Mk1')
  await page.getByRole('link', { name: '← Robots' }).click()
  await page.getByRole('button', { name: 'Duplicate Mk1', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Mk1 (copy)' })).toBeVisible()
  await page.getByRole('button', { name: 'Archive Mk1', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Archived (1)' })).toBeVisible()
  await page.getByRole('button', { name: 'Move Mk1 (copy) to Trash' }).click()
  await page.getByRole('button', { name: 'Trash (1)' }).click()
  await page.getByRole('button', { name: 'Restore Mk1 (copy)' }).click()
  await page.getByRole('button', { name: 'Active (1)' }).click()
  await page.getByRole('button', { name: 'Move Mk1 (copy) to Trash' }).click()
  await page.getByRole('button', { name: 'Trash (1)' }).click()
  await page.getByRole('button', { name: 'Delete Mk1 (copy) permanently' }).click()
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('link', { name: 'Mk1 (copy)' })).toBeVisible()
  await page.getByRole('button', { name: 'Delete Mk1 (copy) permanently' }).click()
  await dialog(page).getByRole('button', { name: 'Delete permanently' }).click()
  await expect(page.getByText('Trash is empty.')).toBeVisible()
})

test('keeps unit choices and custom weight classes', async ({ page }) => {
  await page.goto('./#/settings')
  await page.getByLabel('Robot weight').selectOption('lb')
  await page.getByLabel('Class name').fill('Plant 3.5 lb')
  await page.getByLabel('Class limit', { exact: true }).fill('3.5')
  await page.getByRole('button', { name: 'Add class' }).click()
  await expect(page.getByText('Plant 3.5 lb: 3.5 lb')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Robot weight')).toHaveValue('lb')
  await page.getByRole('link', { name: 'Robots' }).click()
  await page.getByRole('button', { name: 'New robot' }).click()
  await dialog(page).getByLabel('Name').fill('Walker')
  await dialog(page).getByLabel('Weight class').selectOption({ label: 'Plant 3.5 lb' })
  await dialog(page).getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText('3.5 lb', { exact: true })).toBeVisible()
  // Removing the class keeps the robot's own limit.
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Remove Plant 3.5 lb' }).click()
  await page.getByRole('link', { name: 'Robots' }).click()
  await expect(page.getByText('3.5 lb', { exact: true })).toBeVisible()
})

test('data survives closing the browser', async ({ baseURL }) => {
  const profile = mkdtempSync(join(tmpdir(), 'gw-profile-'))
  try {
    let context = await chromium.launchPersistentContext(profile, { baseURL })
    let page = await context.newPage()
    await page.goto('./')
    await create(page, 'Survivor')
    await context.close()
    context = await chromium.launchPersistentContext(profile, { baseURL })
    page = await context.newPage()
    await page.goto('./')
    await expect(page.getByRole('link', { name: 'Survivor' })).toBeVisible()
    await context.close()
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`fits a phone and passes accessibility checks (${colorScheme})`, async ({ page }) => {
    const problems: string[] = []
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
    page.on('pageerror', (e) => problems.push(e.message))
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 375, height: 700 })
    const check = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    await page.goto('./')
    await page.getByRole('button', { name: 'New robot' }).click()
    await dialog(page).getByText('More details').click()
    await check()
    await dialog(page).getByLabel('Name').fill('A_very_long_robot_name_without_any_spaces_at_all_to_wrap')
    await dialog(page).getByRole('button', { name: 'Create' }).click()
    await expect(page.getByRole('link', { name: 'Overview' })).toBeVisible()
    await check()
    await page.getByRole('link', { name: 'Notes' }).click()
    await check()
    await page.getByRole('link', { name: '← Robots' }).click()
    await expect(heading(page, 'Robots')).toBeVisible()
    await check()
    await page.goto('./#/settings')
    await expect(page.getByRole('combobox', { name: 'Currency' })).toBeVisible()
    await check()
    await page.goto('./#/robots/missing')
    await expect(heading(page, 'Robot not found')).toBeVisible()
    expect(problems).toEqual([])
  })
}

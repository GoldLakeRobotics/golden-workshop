import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mockCloud } from './world'

test.use({ locale: 'en-GB' })

const ID1 = '11111111-1111-4111-8111-111111111111'
const row = (page: Page, name: string) => page.locator('tr[data-line]', { has: page.getByLabel(`Name of ${name}`, { exact: true }) })
const cell = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const totals = (page: Page) => page.getByRole('region', { name: 'Totals' })

async function open(page: Page, extra: Record<string, unknown> = {}) {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Bot', weightLimitKg: 1.36, budget: { minor: 50000, currency: 'GBP' }, ...extra })
  await page.goto(`./#/robots/${ID1}/bom`)
  await expect(page.getByRole('table', { name: 'BOM of Bot' })).toBeVisible()
  return world
}
async function add(page: Page, name: string) {
  const box = page.getByLabel('Add a line', { exact: true })
  await box.fill(name)
  await box.press('Enter')
  await expect(cell(page, `Name of ${name}`)).toBeVisible()
}
async function type(page: Page, label: string, text: string) {
  const box = cell(page, label)
  await box.click()
  await box.fill(text)
  await box.press('Tab')
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => expect.soft(e.message).toBe(''))
})

test('builds an assembly by typing, and shows weight and cost with spares and amounts paid kept apart', async ({ page }) => {
  const world = await open(page)
  await expect(page.getByText('No lines yet')).toBeVisible()

  await add(page, 'Drive assembly')
  await page.getByRole('button', { name: 'Add sub-line' }).click()
  const sub = page.getByLabel('Add a sub-line to Drive assembly')
  await sub.fill('Motor')
  await sub.press('Enter')
  await sub.fill('Wheel')
  await sub.press('Enter')
  await sub.press('Escape')
  await expect(row(page, 'Motor')).toBeVisible()
  await expect(row(page, 'Wheel')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Collapse Drive assembly' })).toHaveAttribute('aria-expanded', 'true')

  await type(page, 'Quantity of Motor', '2')
  await type(page, 'Spares of Motor', '1')
  await type(page, 'Estimated weight of Motor', '250')
  await type(page, 'Cost each of Motor', '20')
  await type(page, 'Quantity of Wheel', '4')
  await type(page, 'Estimated weight of Wheel', '0.1 kg')
  await type(page, 'Cost each of Wheel', '5')

  await expect(row(page, 'Motor').locator('[data-col="line-weight"]')).toHaveText('500')
  await expect(row(page, 'Wheel').locator('[data-col="line-weight"]')).toHaveText('400')
  await expect(row(page, 'Drive assembly').locator('[data-col="line-weight"]')).toHaveText('900')
  await expect(row(page, 'Motor').locator('[data-col="line-cost"]')).toHaveText('£40.00')
  await expect(page.getByTestId('bom-weight')).toHaveText('0.9 kg')
  await expect(page.getByTestId('bom-weight-left')).toContainText('0.46 kg left')
  // Spares are in the cost (£20.00 of them) but not in the weight.
  await expect(page.getByTestId('bom-estimated')).toHaveText('£80.00')
  await expect(totals(page)).toContainText('spares £20.00')
  await expect(page.getByTestId('bom-spent')).toHaveText('£0.00')
  await expect(page.getByTestId('bom-budget-left')).toContainText('£420.00 left')

  // What was paid is kept apart from the estimate, and replaces it in the expected total.
  await type(page, 'Amount paid for Motor', '35')
  await expect(page.getByTestId('bom-spent')).toHaveText('£35.00')
  await expect(page.getByTestId('bom-estimated')).toHaveText('£80.00')
  await expect(page.getByTestId('bom-expected')).toHaveText('£55.00')

  // A measured weight is used instead of the estimate, and both are kept.
  await type(page, 'Measured weight of Motor', '240')
  await expect(row(page, 'Motor').locator('[data-col="line-weight"]')).toHaveText('480 ✓')
  await expect(page.getByTestId('bom-weight')).toHaveText('0.88 kg')
  await expect(totals(page)).toContainText('From estimates only: 0.9 kg')

  await expect.poll(() => world.bom.size).toBe(3)
  const motor = [...world.bom.values()].find((l) => l.name === 'Motor')!
  expect(motor).toMatchObject({ quantity: 2, spareQuantity: 1, estimatedMassKg: 0.25, measuredMassKg: 0.24, price: { minor: 2000, currency: 'GBP' }, paid: { minor: 3500, currency: 'GBP' } })
  expect([...world.bom.values()].find((l) => l.name === 'Drive assembly')).toMatchObject({ kind: 'assembly', parentId: null })
  expect(motor.parentId).toBe([...world.bom.values()].find((l) => l.name === 'Drive assembly')!.id)

  await page.reload()
  await expect(cell(page, 'Measured weight of Motor')).toHaveValue('240')
  await expect(page.getByTestId('bom-weight')).toHaveText('0.88 kg')
})

test('never treats an unknown value as zero, and leaves out optional parts that are not included', async ({ page }) => {
  const world = await open(page)
  world.seedLine(ID1, 'a', { name: 'Known', position: 1, estimatedMassKg: 0.5, price: { minor: 1000, currency: 'GBP' } })
  world.seedLine(ID1, 'b', { name: 'Unknown', position: 2 })
  world.seedLine(ID1, 'c', { name: 'Camera', position: 3, optional: true, estimatedMassKg: 0.3, price: { minor: 9000, currency: 'GBP' } })
  await page.reload()
  await expect(page.getByTestId('bom-weight')).toHaveText('at least 0.5 kg')
  await expect(page.getByTestId('bom-weight-left')).toContainText('at most 0.86 kg left')
  await expect(totals(page)).toContainText('1 line has no weight yet, so the total is incomplete.')
  await expect(page.getByTestId('bom-estimated')).toHaveText('at least £10.00')
  await expect(row(page, 'Camera').locator('[data-col="line-weight"]')).toHaveText('not counted')
  await row(page, 'Camera').getByRole('button', { name: 'Not counted' }).click()
  await expect(page.getByTestId('bom-weight')).toHaveText('at least 0.8 kg')
  await expect(page.getByTestId('bom-estimated')).toHaveText('at least £100.00')
  await row(page, 'Camera').getByRole('button', { name: 'Included' }).click()
  await expect(page.getByTestId('bom-weight')).toHaveText('at least 0.5 kg')
  await page.getByLabel('Count all optional lines').check()
  await expect(page.getByTestId('bom-weight')).toHaveText('at least 0.8 kg')
})

test('moves, indents, duplicates and deletes lines, and undoes each of them', async ({ page }) => {
  const world = await open(page)
  await add(page, 'Frame')
  await add(page, 'Plate')
  await add(page, 'Bolt')
  const names = () => page.locator('tr[data-line] input[aria-label^="Name of "]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
  await expect.poll(names).toEqual(['Frame', 'Plate', 'Bolt'])
  await expect.poll(() => world.bom.size).toBe(3)

  // Keyboard: Alt+Shift+Down moves the selected line, and the person stays in the same cell.
  await cell(page, 'Name of Frame').click()
  await page.keyboard.press('Alt+Shift+ArrowDown')
  await expect.poll(names).toEqual(['Plate', 'Frame', 'Bolt'])
  await page.getByRole('button', { name: /^Undo move Frame/ }).click()
  await expect.poll(names).toEqual(['Frame', 'Plate', 'Bolt'])

  // Indent puts a line under the one above it, which becomes an assembly.
  await cell(page, 'Name of Plate').click()
  await page.getByRole('button', { name: 'Indent', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Collapse Frame' })).toBeVisible()
  await expect.poll(() => [...world.bom.values()].find((l) => l.name === 'Frame')?.kind).toBe('assembly')
  await page.getByRole('button', { name: 'Outdent', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Collapse Frame' })).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expect.poll(names).toEqual(['Frame', 'Plate', 'Bolt'])

  // Duplicate, then undo by the keyboard.
  await cell(page, 'Name of Bolt').click()
  await page.getByRole('button', { name: 'Duplicate line' }).click()
  await expect.poll(names).toEqual(['Frame', 'Plate', 'Bolt', 'Bolt'])
  await expect.poll(() => world.bom.size).toBe(4)
  await page.getByRole('button', { name: /^Undo duplicate Bolt/ }).click()
  await expect.poll(names).toEqual(['Frame', 'Plate', 'Bolt'])
  await expect.poll(() => world.bom.size).toBe(3)

  // Delete an assembly with a sub-line: asks first, removes both, and the undo brings both back.
  await cell(page, 'Name of Plate').click()
  await page.getByRole('button', { name: 'Indent', exact: true }).click()
  await cell(page, 'Name of Frame').click()
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Delete “Frame” and its 1 sub-line')
    void dialog.accept()
  })
  await page.getByRole('button', { name: 'Delete line' }).click()
  await expect.poll(names).toEqual(['Bolt'])
  await expect.poll(() => world.bom.size).toBe(1)
  await page.getByRole('button', { name: /^Undo delete Frame/ }).click()
  await expect.poll(names).toEqual(['Frame', 'Plate', 'Bolt'])
  await expect.poll(() => world.bom.size).toBe(3)
  const frame = [...world.bom.values()].find((l) => l.name === 'Frame')!
  expect([...world.bom.values()].find((l) => l.name === 'Plate')!.parentId).toBe(frame.id)
})

test('keeps the other parts in the details dialog, and a pack price is worked out per unit', async ({ page }) => {
  const world = await open(page)
  await add(page, 'Screw')
  await type(page, 'Quantity of Screw', '8')
  await page.getByRole('button', { name: 'Details for Screw' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Manufacturer').fill('Acme')
  await d.getByLabel('Supplier').fill('Fastener Co')
  await d.getByLabel('Product link').fill('https://example.com/screw')
  await d.getByLabel('Price', { exact: true }).fill('5')
  await d.getByLabel('Units per pack').fill('100')
  await d.getByRole('button', { name: 'Add specification' }).click()
  await d.getByLabel('Specification 1 name').fill('Thread')
  await d.getByLabel('Specification 1 value').fill('M3')
  await d.getByLabel('Notes').fill('Button head')
  await d.getByRole('button', { name: 'Save' }).click()
  await expect(d).toHaveCount(0)
  // £5.00 for 100 is £0.05 each, so eight cost £0.40. The cell is a sum now and cannot be typed into.
  await expect(row(page, 'Screw').locator('[data-col="line-cost"]')).toHaveText('£0.40')
  await expect(page.getByLabel('Cost each of Screw')).toHaveCount(0)
  await expect(page.getByTestId('bom-estimated')).toContainText('£0.40')
  await expect.poll(() => [...world.bom.values()][0]).toMatchObject({
    manufacturer: 'Acme', supplier: 'Fastener Co', productUrl: 'https://example.com/screw', unitsPerPack: 100, price: { minor: 500, currency: 'GBP' },
    attributes: [{ name: 'Thread', type: 'text', value: 'M3', unit: '' }], notes: 'Button head',
  })
  // Only a name is required, and a bad value says what is wrong.
  await page.getByRole('button', { name: 'Details for Screw' }).click()
  await d.getByLabel('Units per pack').fill('0')
  await expect(d.getByRole('alert')).toContainText('Units per pack')
  await expect(d.getByRole('button', { name: 'Save' })).toBeDisabled()
  await d.getByRole('button', { name: 'Cancel' }).click()
  await type(page, 'Quantity of Screw', '0')
  await expect(cell(page, 'Quantity of Screw')).toHaveAttribute('aria-invalid', 'true')
  await cell(page, 'Quantity of Screw').press('Escape')
  await expect(cell(page, 'Quantity of Screw')).toHaveValue('8')
})

test('never overwrites a change made elsewhere: the person chooses', async ({ page }) => {
  const world = await open(page)
  world.seedLine(ID1, 'l1', { name: 'Motor', position: 1, quantity: 1 })
  await page.reload()
  await expect(cell(page, 'Name of Motor')).toBeVisible()
  world.elsewhereLine('l1', { name: 'Motor (renamed elsewhere)' })
  await type(page, 'Quantity of Motor', '3')
  await expect(page.getByRole('alert').filter({ hasText: 'was changed on another device' })).toBeVisible()
  expect(world.bom.get('l1')).toMatchObject({ name: 'Motor (renamed elsewhere)', quantity: 1 }) // nothing was overwritten
  await page.getByRole('button', { name: 'Save mine instead' }).click()
  await expect.poll(() => world.bom.get('l1')).toMatchObject({ quantity: 3, name: 'Motor (renamed elsewhere)', version: 3 })

  const renamed = 'Quantity of Motor (renamed elsewhere)'
  await expect(cell(page, renamed)).toHaveValue('3')
  world.elsewhereLine('l1', { quantity: 9 })
  await type(page, renamed, '4')
  await page.getByRole('button', { name: 'Use the latest' }).click()
  await expect(cell(page, renamed)).toHaveValue('9')
  expect(world.bom.get('l1')).toMatchObject({ quantity: 9 })
})

test('says when a change is not saved and sends it again on request', async ({ page }) => {
  const world = await open(page)
  world.seedLine(ID1, 'l1', { name: 'Motor', position: 1 })
  await page.reload()
  world.failBom = true
  await type(page, 'Quantity of Motor', '5')
  await expect(page.getByRole('alert').filter({ hasText: 'is not saved' })).toBeVisible()
  await expect(cell(page, 'Quantity of Motor')).toHaveValue('5') // what was typed is kept
  world.failBom = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => world.bom.get('l1')?.quantity).toBe(5)
})

test('a duplicate of the robot has its own copy of the lines, and the Overview shows the headlines', async ({ page }) => {
  const world = await open(page)
  world.seedLine(ID1, 'p', { name: 'Drive', position: 1, kind: 'assembly' })
  world.seedLine(ID1, 'c', { name: 'Motor', position: 1, parentId: 'p', estimatedMassKg: 0.4, price: { minor: 2500, currency: 'GBP' } })
  await page.goto(`./#/robots/${ID1}`)
  await expect(page.getByRole('heading', { name: 'From the BOM' })).toBeVisible()
  await expect(page.getByTestId('bom-weight')).toHaveText('0.4 kg')
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bot (copy)' })).toBeVisible()
  await expect.poll(() => world.bom.size).toBe(4)
  const copies = [...world.bom.values()].filter((l) => l.robotId !== ID1)
  expect(copies.map((l) => l.name).sort()).toEqual(['Drive', 'Motor'])
  expect(copies.find((l) => l.name === 'Motor')!.parentId).toBe(copies.find((l) => l.name === 'Drive')!.id)
  expect(copies.every((l) => l.id !== 'p' && l.id !== 'c')).toBe(true)
  await page.getByRole('link', { name: 'BOM', exact: true }).click()
  await expect(cell(page, 'Name of Motor')).toBeVisible()
})

test('a robot on This device has no BOM tab content, only an explanation', async ({ page }) => {
  await mockCloud(page)
  await page.goto('./')
  await page.getByRole('complementary').getByLabel('Workspace').selectOption('device')
  await page.getByRole('button', { name: 'New robot' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Local bot')
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click()
  await page.getByRole('link', { name: 'BOM', exact: true }).click()
  await expect(page.getByText('The BOM is part of My workshop')).toBeVisible()
})

test('is usable and passes the accessibility checks in light and dark, and on a phone', async ({ page }) => {
  const world = await open(page)
  world.seedLine(ID1, 'p', { name: 'Drive', position: 1, kind: 'assembly' })
  world.seedLine(ID1, 'c', { name: 'Motor', position: 1, parentId: 'p', estimatedMassKg: 0.4, price: { minor: 2500, currency: 'GBP' }, optional: true })
  world.seedLine(ID1, 'x', { name: 'Pack item', position: 2, price: { minor: 500, currency: 'GBP' }, unitsPerPack: 10 })
  await page.reload()
  await expect(cell(page, 'Name of Motor')).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    expect((await new AxeBuilder({ page }).analyze()).violations, scheme).toEqual([])
  }
  await page.getByRole('button', { name: 'Details for Motor' }).click()
  expect((await new AxeBuilder({ page }).analyze()).violations, 'details').toEqual([])
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.setViewportSize({ width: 375, height: 700 })
  await expect(cell(page, 'Name of Motor')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: /Measured/ })).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Details for Motor' }).click()
  await expect(page.getByRole('dialog').getByLabel('Measured', { exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations, 'phone').toEqual([])
})

test('stays quick with 500 lines', async ({ page }) => {
  const world = await open(page)
  for (let i = 1; i <= 500; i++)
    world.seedLine(ID1, `l${i}`, { name: `Line ${i}`, position: i, parentId: i % 10 === 0 || i === 1 ? null : `l${i - (i % 10)}`.replace('l0', 'l1'), kind: i % 10 === 0 ? 'assembly' : 'cots', estimatedMassKg: 0.001 * i, price: { minor: i, currency: 'GBP' } })
  await page.reload()
  await expect(cell(page, 'Name of Line 1')).toBeVisible()
  const ms = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('[aria-label="Quantity of Line 1"]')!
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '3')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const start = performance.now()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return performance.now() - start
  })
  expect(ms).toBeLessThan(200)
  await expect(page.getByTestId('bom-weight')).toContainText('kg')
})

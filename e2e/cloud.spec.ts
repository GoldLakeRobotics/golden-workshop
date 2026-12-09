import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'en-GB' })

const API = 'https://api.goldlakerobotics.com'
const ORIGIN = 'http://localhost:4173'
const ME = { id: 'u1', email: 'alice@example.com', name: 'Alice' }
const jwt = () => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url')}.s`
type Rec = Record<string, unknown> & { id: string; version: number }

/** A pretend cloud service that keeps versions the way the real one does. The real one is tested in tests/api. */
async function mockCloud(page: Page) {
  const world = {
    session: ME as typeof ME | null,
    offline: false,
    robots: new Map<string, Rec>(),
    settings: { currency: 'GBP', weightClasses: [] as unknown[], version: 1 },
  }
  const robot = (body: Record<string, unknown>): Rec => ({
    description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept', cadUrl: '', notes: '', coverImageId: null,
    archivedAt: null, deletedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...body, version: 1,
  } as unknown as Rec)
  await page.addInitScript((me) => localStorage.setItem('golden-workshop.account', JSON.stringify(me)), ME)
  await page.route(`${API}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = request.postData() ? (JSON.parse(request.postData()!) as Record<string, any>) : {}
    const cors = { 'access-control-allow-origin': ORIGIN, 'access-control-allow-credentials': 'true' }
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: cors })
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' } })
    if (world.offline) return route.abort('internetdisconnected')
    const key = `${request.method()} ${url.pathname}`
    if (key === 'GET /managed/get-session') return json(world.session ? { user: world.session } : null)
    if (key === 'GET /managed/token') return world.session ? json({ token: jwt() }) : json({ code: 'UNAUTHORIZED' }, 401)
    if (key === 'POST /managed/sign-in/email') {
      if (body.password !== 'correct horse battery') return json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, 401)
      world.session = ME
      return json({ ok: true })
    }
    if (key === 'POST /managed/sign-out') {
      world.session = null
      return json({ ok: true })
    }
    if (url.pathname.startsWith('/v1') && !world.session) return json({ code: 'SESSION_ENDED' }, 401)
    if (key === 'GET /v1/me') return json({ userId: 'u1', status: 'active', displayName: null, preferences: {} })
    if (key === 'GET /v1/workspaces') return json({ workspaces: [{ id: 'w1', name: 'My workshop', kind: 'personal' }] })
    if (key === 'GET /v1/workspaces/w1/settings') return json(world.settings)
    if (key === 'GET /v1/workspaces/w1/robots') return json({ robots: [...world.robots.values()] })
    if (key === 'POST /v1/workspaces/w1/robots') {
      const made = world.robots.get(body.id) ?? robot(body)
      world.robots.set(made.id, made)
      return json(made, 201)
    }
    if (key === 'POST /v1/workspaces/w1/import') {
      const skipped: string[] = []
      let copied = 0
      for (const r of body.robots as Record<string, unknown>[]) {
        if (world.robots.has(r.id as string)) skipped.push(r.id as string)
        else {
          world.robots.set(r.id as string, robot(r))
          copied++
        }
      }
      return json({ copied, skipped })
    }
    const m = /^\/v1\/workspaces\/w1\/robots\/([^/]+)$/.exec(url.pathname)
    if (m && request.method() === 'PATCH') {
      const current = world.robots.get(m[1]!)
      if (!current) return json({ code: 'NOT_FOUND' }, 404)
      if (current.version !== body.version)
        return json({ error: 'This robot was changed on another device or tab.', code: 'VERSION_CONFLICT', current }, 409)
      const next = { ...current, ...body.changes, version: current.version + 1 }
      world.robots.set(current.id, next)
      return json(next)
    }
    return json({ code: 'NOT_FOUND' }, 404)
  })
  return Object.assign(world, {
    seed: (id: string, fields: Record<string, unknown>) => world.robots.set(id, robot({ id, ...fields })),
    elsewhere: (id: string, changes: Record<string, unknown>) => {
      const r = world.robots.get(id)!
      world.robots.set(id, { ...r, ...changes, version: r.version + 1 })
    },
  })
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const dialog = (page: Page) => page.getByRole('dialog')
const main = (page: Page) => page.getByRole('main')
const workspace = (page: Page) => page.getByRole('complementary').getByLabel('Workspace')
const ID1 = '11111111-1111-4111-8111-111111111111'

async function create(page: Page, name: string) {
  await page.getByRole('button', { name: 'New robot' }).click()
  await dialog(page).getByLabel('Name').fill(name)
  await dialog(page).getByRole('button', { name: 'Create' }).click()
  await expect(heading(page, name)).toBeVisible()
}
const deviceRobots = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('golden-workshop')
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('robots')) return resolve(0)
          const count = db.transaction('robots').objectStore('robots').count()
          count.onsuccess = () => resolve(count.result)
        }
      }),
  )

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => expect.soft(e.message).toBe(''))
})

test('an approved account starts in My workshop, and robots are kept in the cloud only', async ({ page }) => {
  const world = await mockCloud(page)
  await page.goto('./')
  await expect(workspace(page)).toHaveValue('cloud')
  await expect(page.getByText('No robots yet')).toBeVisible()
  await create(page, 'Cloud crusher')
  expect([...world.robots.values()].map((r) => r.name)).toEqual(['Cloud crusher'])
  await expect(page.getByRole('status').first()).toContainText('Saved at')

  await page.getByRole('button', { name: 'Edit' }).click()
  await dialog(page).getByLabel('Status').selectOption('building')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByText('Building')).toBeVisible()
  expect([...world.robots.values()][0]).toMatchObject({ status: 'building', version: 2 })

  await page.getByRole('link', { name: 'Notes' }).click()
  await page.getByLabel('Notes').fill('Check the belt')
  await expect.poll(() => [...world.robots.values()][0]!.notes).toBe('Check the belt')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await page.reload()
  await expect(heading(page, 'Cloud crusher')).toBeVisible()
  // Nothing about it was written to this device.
  expect(await deviceRobots(page)).toBe(0)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('Check the belt')
})

test('keeps typed notes when leaving the page straight away', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Scribe' })
  await page.goto('./#/robots/' + ID1 + '/notes')
  await page.getByLabel('Notes').fill('Typed quickly')
  await page.getByRole('link', { name: 'Overview' }).click()
  await page.getByRole('link', { name: 'Notes' }).click()
  await expect(page.getByLabel('Notes')).toHaveValue('Typed quickly')
  await expect.poll(() => world.robots.get(ID1)!.notes).toBe('Typed quickly')
})

test('the two workspaces are separate, and device robots are copied only on request', async ({ page }) => {
  const world = await mockCloud(page)
  await page.goto('./')
  await workspace(page).selectOption('device')
  await create(page, 'Local robot')
  expect(world.robots.size).toBe(0)
  await page.getByRole('link', { name: '← Robots' }).click()
  await workspace(page).selectOption('cloud')
  await expect(page.getByText('No robots yet')).toBeVisible()
  expect(world.robots.size).toBe(0)

  await page.getByRole('button', { name: 'Copy projects from this device…' }).click()
  await expect(dialog(page).getByText('Cover images are not copied yet')).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Copy 1' }).click()
  await expect(dialog(page).getByRole('status')).toContainText('Copied 1 robot to My workshop.')
  await dialog(page).getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('link', { name: 'Local robot' })).toBeVisible()
  expect(world.robots.size).toBe(1)

  // Again: nothing is duplicated.
  await page.getByRole('button', { name: 'Copy projects from this device…' }).click()
  await dialog(page).getByRole('button', { name: 'Copy 1' }).click()
  await expect(dialog(page).getByRole('status')).toContainText('Copied 0 robots')
  await expect(dialog(page).getByRole('status')).toContainText('Skipped 1 that was already there: Local robot')
  expect(world.robots.size).toBe(1)
  await dialog(page).getByRole('button', { name: 'Done' }).click()
  // The device was left alone.
  expect(await deviceRobots(page)).toBe(1)
})

test('when disconnected editing pauses, input is kept, and it is saved once the connection returns', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Steady' })
  await page.goto('./#/robots/' + ID1 + '/notes')
  await expect(page.getByLabel('Notes')).toBeVisible()
  world.offline = true
  await page.getByLabel('Notes').fill('Written while the line dropped')
  await page.getByLabel('Notes').blur()
  await expect(page.getByRole('alert').filter({ hasText: 'You are disconnected. Cloud projects cannot be edited until the connection returns.' })).toBeVisible()
  await expect(page.getByLabel('Notes')).toHaveAttribute('readonly', '')
  await expect(page.getByLabel('Notes')).toHaveValue('Written while the line dropped')
  await expect(main(page).getByRole('status').last()).toContainText('Not saved')
  await expect(page.getByRole('button', { name: 'Edit' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Duplicate' })).toBeDisabled()
  expect(world.robots.get(ID1)!.notes).toBe('')

  world.offline = false
  await page.getByRole('button', { name: 'Try again' }).first().click()
  await expect.poll(() => world.robots.get(ID1)!.notes).toBe('Written while the line dropped')
  await expect(page.getByText('You are disconnected')).toHaveCount(0)
  await expect(page.getByLabel('Notes')).not.toHaveAttribute('readonly', '')
  await expect(page.getByRole('button', { name: 'Edit' })).toBeEnabled()
})

test('a change made elsewhere is reported, nothing is overwritten, and the person chooses', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Contested', notes: 'original' })
  await page.goto('./#/robots/' + ID1 + '/notes')
  await expect(page.getByLabel('Notes')).toHaveValue('original')
  world.elsewhere(ID1, { notes: 'from the other device' })
  await page.getByLabel('Notes').fill('from this tab')
  const alert = page.getByRole('alert').filter({ hasText: 'changed on another device or tab' })
  await expect(alert).toBeVisible()
  await expect(page.getByLabel('Notes')).toHaveValue('from this tab')
  expect(world.robots.get(ID1)!.notes).toBe('from the other device')

  const results = await new AxeBuilder({ page }).analyze()
  expect(results.violations).toEqual([])

  // It changes again while the person is deciding: they are told, and still nothing is overwritten.
  world.elsewhere(ID1, { name: 'Renamed' })
  await alert.getByRole('button', { name: 'Save mine over it' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'changed again' })).toBeVisible()
  expect(world.robots.get(ID1)).toMatchObject({ notes: 'from the other device', name: 'Renamed' })

  await page.getByRole('button', { name: 'Save mine over it' }).click()
  await expect.poll(() => world.robots.get(ID1)!.notes).toBe('from this tab')
  await expect(page.getByRole('alert')).toHaveCount(0)

  // And the other choice.
  world.elsewhere(ID1, { notes: 'later elsewhere' })
  await page.getByLabel('Notes').fill('another try')
  await page.getByRole('button', { name: 'Use the latest' }).click()
  await expect(page.getByLabel('Notes')).toHaveValue('later elsewhere')
  expect(world.robots.get(ID1)!.notes).toBe('later elsewhere')
})

test('an edit form keeps its input and offers the same choice on a conflict', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Formal' })
  await page.goto('./#/robots/' + ID1)
  await page.getByRole('button', { name: 'Edit' }).click()
  world.elsewhere(ID1, { description: 'someone else' })
  await dialog(page).getByLabel('Name').fill('Formal 2')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page).getByRole('alert').first()).toContainText('changed on another device')
  await expect(dialog(page).getByLabel('Name')).toHaveValue('Formal 2')
  expect(world.robots.get(ID1)!.name).toBe('Formal')
  await dialog(page).getByRole('button', { name: 'Save mine over it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(world.robots.get(ID1)).toMatchObject({ name: 'Formal 2', description: 'someone else' })
})

test('when the session ends the person signs in again on the spot and nothing is lost', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Persistent' })
  await page.goto('./#/robots/' + ID1 + '/notes')
  await expect(page.getByLabel('Notes')).toBeVisible()
  world.session = null
  await page.getByLabel('Notes').fill('typed after expiry')
  const again = dialog(page)
  await expect(again.getByRole('heading', { name: 'Sign in again' })).toBeVisible()
  await expect(again.getByLabel('Email')).toHaveValue('alice@example.com')
  await expect(again.getByText('What you typed is kept')).toBeVisible()
  expect(world.robots.get(ID1)!.notes).toBe('')

  const results = await new AxeBuilder({ page }).analyze()
  expect(results.violations).toEqual([])

  await again.getByLabel('Password').fill('wrong one here')
  await again.getByRole('button', { name: 'Sign in' }).click()
  await expect(again.getByRole('alert')).toContainText('do not match')
  await again.getByLabel('Password').fill('correct horse battery')
  await again.getByRole('button', { name: 'Sign in' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(() => world.robots.get(ID1)!.notes).toBe('typed after expiry')
  await expect(page.getByLabel('Notes')).toHaveValue('typed after expiry')
})

test('signing out warns when something is not saved', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Warned' })
  await page.goto('./#/robots/' + ID1 + '/notes')
  await expect(page.getByLabel('Notes')).toBeVisible()
  world.offline = true
  await page.getByLabel('Notes').fill('unsaved words')
  await page.getByLabel('Notes').blur()
  await expect(page.getByText('You are disconnected')).toBeVisible()
  let asked = ''
  page.once('dialog', (d) => {
    asked = d.message()
    void d.dismiss()
  })
  await page.getByRole('link', { name: /Alice/ }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect.poll(() => asked).toContain('not saved yet')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page.getByRole('complementary')).toContainText('Alice')
})

test('cloud screens have no accessibility problems and fit a phone', async ({ page }) => {
  const world = await mockCloud(page)
  world.seed(ID1, { name: 'Accessible', notes: 'n' })
  for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 700 }]) {
    await page.setViewportSize(size)
    for (const path of ['./', './#/robots/' + ID1, './#/robots/' + ID1 + '/notes', './#/settings']) {
      await page.goto(path)
      await page.reload()
      await expect(main(page)).toContainText(/Accessible|Robots|Settings/)
      expect((await new AxeBuilder({ page }).analyze()).violations, path).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('./')
  await page.getByRole('button', { name: 'Copy projects from this device…' }).click()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})

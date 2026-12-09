import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const API = 'https://api.goldlakerobotics.com'
const jwt = () => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url')}.s`

interface World {
  session: { id: string; email: string; name: string } | null
  status: 'pending' | 'active' | 'blocked' | 'deleted' | null
  displayName: string | null
  offline: boolean
  registered: boolean
  deletions: number
}

/** A pretend account service: the real one is tested in tests/api and checked live. */
async function mockService(page: Page, partial: Partial<World> = {}) {
  const world: World = { session: null, status: null, displayName: null, offline: false, registered: false, deletions: 0, ...partial }
  await page.route(`${API}/**`, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const body = request.postData() ? (JSON.parse(request.postData()!) as Record<string, string>) : {}
    const json = (data: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: { 'access-control-allow-origin': 'http://localhost:4173', 'access-control-allow-credentials': 'true' } })
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': 'http://localhost:4173', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' } })
    if (world.offline) return route.abort('internetdisconnected')
    switch (`${request.method()} ${path}`) {
      case 'GET /managed/get-session':
        return json(world.session ? { user: world.session } : null)
      case 'GET /managed/token':
        return world.session ? json({ token: jwt() }) : json({ code: 'UNAUTHORIZED' }, 401)
      case 'POST /managed/sign-in/email':
        if (body.password !== 'correct horse battery') return json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, 401)
        world.session = { id: 'u1', email: body.email!, name: 'Alice' }
        return json({ ok: true })
      case 'POST /managed/sign-up/email':
        if (body.email === 'taken@example.com') return json({ code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' }, 422)
        world.registered = true
        return json({ user: { id: 'u1' } })
      case 'POST /managed/email-otp/verify-email':
        if (body.otp !== '123456') return json({ code: 'INVALID_OTP' }, 400)
        return json({ status: true })
      case 'POST /managed/request-password-reset':
        return json({ status: true })
      case 'POST /managed/reset-password':
        return body.token === 'good-token' ? json({ status: true }) : json({ code: 'INVALID_TOKEN' }, 400)
      case 'POST /managed/sign-out':
        world.session = null
        return json({ ok: true })
      case 'GET /v1/me':
        return json({ userId: 'u1', status: world.status, displayName: world.displayName })
      case 'POST /v1/me':
        world.status ??= 'pending'
        return json({ userId: 'u1', status: world.status, displayName: world.displayName })
      case 'PATCH /v1/me':
        world.displayName = body.displayName ?? null
        return json({ userId: 'u1', status: world.status, displayName: world.displayName })
      case 'DELETE /v1/account':
        if (body.password !== 'correct horse battery') return json({ code: 'PASSWORD_WRONG', error: 'That password is not right.' }, 403)
        world.deletions++
        return json({ ok: true })
    }
    return json({ code: 'NOT_FOUND' }, 404)
  })
  return world
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const sidebar = (page: Page) => page.getByRole('complementary')

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => expect.soft(e.message).toBe(''))
})

test('the app works without an account, and says so', async ({ page }) => {
  await mockService(page)
  await page.goto('./')
  await expect(heading(page, 'Robots')).toBeVisible()
  await expect(sidebar(page)).toContainText('Not signed in')
  await expect(sidebar(page)).toContainText('Using this device only')
  await page.getByRole('link', { name: /Not signed in/ }).click()
  await expect(heading(page, 'Account')).toBeVisible()
  await expect(page.getByText('You do not need an account')).toBeVisible()
  await expect(page.getByText('never uploads anything')).toBeVisible()
})

test('shows a clear message for a wrong password and signs in with the right one', async ({ page }) => {
  const world = await mockService(page, { status: 'active' })
  await page.goto('./#/account')
  await page.getByLabel('Email').fill('alice@example.com')
  await page.getByLabel('Password').fill('wrong password here')
  await page.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(page.getByRole('alert')).toContainText('do not match')
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(page.getByRole('heading', { name: 'You', exact: true })).toBeVisible()
  await expect(page.getByRole('main').getByText('alice@example.com')).toBeVisible()
  await expect(page.getByText('Your account was checked just now')).toBeVisible()
  await expect(sidebar(page)).toContainText('Connected')
  // Remembered after a reload, without asking again.
  await page.reload()
  await expect(page.getByRole('main').getByText('alice@example.com')).toBeVisible()
  // The token is never kept on the device.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  expect(stored).not.toContain('h.')
  expect(stored).not.toContain('correct horse')
  world.session = null
})

test('creating an account asks for the emailed code, then waits for approval', async ({ page }) => {
  const world = await mockService(page)
  await page.goto('./#/account')
  await page.getByRole('button', { name: 'Create account' }).first().click()
  await page.getByLabel('Your name').fill('Alice')
  await page.getByLabel('Email').fill('taken@example.com')
  await page.getByLabel('Password').fill('short')
  await page.getByRole('button', { name: 'Create account' }).last().click()
  await expect(page.getByRole('alert')).toContainText('at least 10 characters')
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Create account' }).last().click()
  await expect(page.getByRole('alert')).toContainText('already an account')
  await page.getByLabel('Email').fill('alice@example.com')
  await page.getByRole('button', { name: 'Create account' }).last().click()
  await expect(page.getByText('We sent a code to')).toBeVisible()
  await page.getByLabel('Code').fill('000000')
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByRole('alert')).toContainText('not right')
  await page.getByLabel('Code').fill('123456')
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText('Your email is confirmed')).toBeVisible()
  expect(world.registered).toBe(true)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(page.getByRole('main').getByText('Waiting for approval')).toBeVisible()
  await expect(page.getByText('approved by hand')).toBeVisible()
  await expect(sidebar(page)).toContainText('Waiting for approval')
  // A waiting account has no profile section to edit.
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0)
})

test('an approved person can change their name and sign out; the device keeps its robots', async ({ page }) => {
  await mockService(page, { session: { id: 'u1', email: 'alice@example.com', name: 'Alice' }, status: 'active' })
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('golden-workshop.account', JSON.stringify({ id: 'u1', email: 'alice@example.com', name: 'Alice' })))
  await page.goto('./#/account')
  await page.reload()
  await page.getByLabel('Name', { exact: true }).fill('Alice B')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' }).last()).toBeVisible()
  await expect(sidebar(page)).toContainText('Not signed in')
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))
  expect(dbs.filter((n) => n?.startsWith('golden-workshop~'))).toEqual([])
  await page.getByRole('navigation').getByRole('link', { name: 'Robots' }).click()
  await expect(heading(page, 'Robots')).toBeVisible()
})

test('says when the session has ended, and when the device is offline', async ({ page }) => {
  const world = await mockService(page, { session: { id: 'u1', email: 'alice@example.com', name: 'Alice' }, status: 'active' })
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('golden-workshop.account', JSON.stringify({ id: 'u1', email: 'alice@example.com', name: 'Alice' })))
  await page.goto('./#/account')
  await page.reload()
  await expect(page.getByText('Your account was checked just now')).toBeVisible()
  world.offline = true
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await expect(page.getByRole('status').filter({ hasText: 'Offline' })).toBeVisible()
  await expect(sidebar(page)).toContainText('Offline')
  world.offline = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Your account was checked just now')).toBeVisible()
  world.session = null
  await page.reload()
  await expect(page.getByText('You have been signed out of alice@example.com')).toBeVisible()
  await expect(page.getByText('Your robots on this device are untouched')).toBeVisible()
  await expect(sidebar(page)).toContainText('Sign in again')
})

test('password reset: asks for a link, then accepts a new password from the link', async ({ page }) => {
  await mockService(page)
  await page.goto('./#/account')
  await page.getByRole('button', { name: 'Forgot your password?' }).click()
  await page.getByLabel('Email').fill('alice@example.com')
  await page.getByRole('button', { name: 'Send the link' }).click()
  await expect(page.getByText('If there is an account for')).toBeVisible()
  // Opening the emailed link: the token is taken out of the address.
  await page.goto('./?token=good-token')
  await expect(heading(page, 'Choose a new password')).toBeVisible()
  expect(page.url()).not.toContain('token')
  await page.getByLabel('New password', { exact: true }).fill('a brand new password')
  await page.getByLabel('Repeat the new password').fill('different password!')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByRole('alert')).toContainText('not the same')
  await page.getByLabel('Repeat the new password').fill('a brand new password')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByText('Your password has been changed')).toBeVisible()
})

test('a used or expired reset link explains what to do', async ({ page }) => {
  await mockService(page)
  await page.goto('./?token=old-token')
  await page.getByLabel('New password', { exact: true }).fill('a brand new password')
  await page.getByLabel('Repeat the new password').fill('a brand new password')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByRole('alert')).toContainText('expired or was already used')
  await page.goto('./?error=INVALID_TOKEN')
  await expect(page.getByText('expired, was already used')).toBeVisible()
})

test('deleting the account needs the password and ends signed out with an explanation', async ({ page }) => {
  const world = await mockService(page, { session: { id: 'u1', email: 'alice@example.com', name: 'Alice' }, status: 'active' })
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('golden-workshop.account', JSON.stringify({ id: 'u1', email: 'alice@example.com', name: 'Alice' })))
  await page.goto('./#/account')
  await page.reload()
  await page.getByRole('button', { name: 'Delete my account…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' })
  await expect(dialog).toContainText('not affected')
  await expect(dialog.getByRole('button', { name: 'Delete my account' })).toBeDisabled()
  await dialog.getByLabel('Your password, to confirm').fill('not the password')
  await dialog.getByRole('button', { name: 'Delete my account' }).click()
  await expect(dialog.getByRole('alert')).toContainText('not right')
  expect(world.deletions).toBe(0)
  await dialog.getByLabel('Your password, to confirm').fill('correct horse battery')
  await dialog.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page.getByText('are being deleted')).toBeVisible()
  expect(world.deletions).toBe(1)
  await expect(sidebar(page)).toContainText('Not signed in')
})

test('the account pages have no accessibility problems, and fit a phone', async ({ page }) => {
  const world = await mockService(page)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.goto('./#/account')
    await expect(heading(page, 'Account')).toBeVisible()
    await page.getByRole('button', { name: 'Create account' }).first().click()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  }
  world.session = { id: 'u1', email: 'alice@example.com', name: 'Alice' }
  world.status = 'active'
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('golden-workshop.account', JSON.stringify({ id: 'u1', email: 'alice@example.com', name: 'Alice' })))
  await page.goto('./#/account')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'You', exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.getByRole('button', { name: 'Delete my account…' }).click()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 375, height: 800 })
  await page.reload()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow).toBe(false)
})

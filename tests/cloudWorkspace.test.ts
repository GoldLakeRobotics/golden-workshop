// The cloud workspace store against a pretend service that keeps versions the way the real one does (specification section 23).
// Every rule under "Unsaved input is never lost" has a test here.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/cloud/config', () => ({ API_ORIGIN: 'https://api.test', cloudEnabled: true }))

const jwt = () => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })).replace(/=/g, '')}.s`
const ME = { id: 'u1', email: 'a@example.com', name: 'Alice' }
type Rec = Record<string, unknown> & { id: string; version: number }

function service() {
  const w = {
    robots: new Map<string, Rec>(),
    settings: { currency: 'USD', weightClasses: [] as unknown[], version: 1 },
    prefs: {} as Record<string, string>,
    session: ME as typeof ME | null,
    down: false,
    /** Holds every PATCH until released, to test input typed while a save is in flight. */
    hold: null as null | Promise<void>,
    /** Holds the robot list until released. */
    holdList: null as null | Promise<void>,
    /** Answers the next POST after storing it with a lost connection. */
    loseNextAnswer: false,
    patches: [] as { id: string; version: number; changes: Record<string, unknown> }[],
  }
  const robot = (id: string, extra: Record<string, unknown> = {}): Rec => ({
    id, name: 'Bot', description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept', cadUrl: '', notes: '',
    coverImageId: null, archivedAt: null, deletedAt: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', version: 1, ...extra,
  })
  w.robots.set('r1', robot('r1', { name: 'First' }))
  /** Another device changes a robot. */
  const elsewhere = (id: string, changes: Record<string, unknown>) => {
    const r = w.robots.get(id)!
    w.robots.set(id, { ...r, ...changes, version: r.version + 1 })
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (w.down) throw new TypeError('Failed to fetch')
    const path = String(url).replace('https://api.test', '')
    const method = init?.method ?? 'GET'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, any>) : {}
    if (path === '/managed/get-session') return json(w.session ? { user: w.session } : null)
    if (path === '/managed/token') return w.session ? json({ token: jwt() }) : json({ code: 'UNAUTHORIZED' }, 401)
    if (path === '/v1/me') return json({ userId: 'u1', status: 'active', displayName: null, preferences: w.prefs })
    if (path === '/v1/workspaces') return json({ workspaces: [{ id: 'w1', name: 'My workshop', kind: 'personal' }] })
    if (path === '/v1/workspaces/w1/robots' && method === 'GET') {
      const list = [...w.robots.values()].map((r) => ({ ...r }))
      await w.holdList
      return json({ robots: list })
    }
    if (path === '/v1/workspaces/w1/settings') return json(w.settings)
    if (path === '/v1/workspaces/w1/robots' && method === 'POST') {
      const existing = w.robots.get(body.id)
      const made = existing ?? robot(body.id, body)
      w.robots.set(made.id, made)
      if (w.loseNextAnswer) {
        w.loseNextAnswer = false
        throw new TypeError('Failed to fetch')
      }
      return json(made, 201)
    }
    const m = /^\/v1\/workspaces\/w1\/robots\/([^/?]+)/.exec(path)
    if (m && method === 'PATCH') {
      await w.hold
      if (w.down) throw new TypeError('Failed to fetch')
      if (!w.session) return json({ code: 'SESSION_ENDED' }, 401)
      const current = w.robots.get(m[1]!)
      if (!current) return json({ code: 'NOT_FOUND' }, 404)
      w.patches.push({ id: m[1]!, version: body.version, changes: body.changes })
      if (current.version !== body.version) return json({ error: 'This robot was changed on another device or tab.', code: 'VERSION_CONFLICT', current }, 409)
      const next = { ...current, ...body.changes, version: current.version + 1 }
      w.robots.set(current.id, next)
      return json(next)
    }
    if (m && method === 'DELETE') {
      const version = Number(new URL(String(url)).searchParams.get('version'))
      const current = w.robots.get(m[1]!)
      if (current && current.version !== version) return json({ error: 'changed', code: 'VERSION_CONFLICT', current }, 409)
      w.robots.delete(m[1]!)
      return json({ ok: true })
    }
    return json({ code: 'NOT_FOUND' }, 404)
  }))
  return Object.assign(w, { robot, elsewhere })
}

const input = { name: 'New', description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept' as const, cadUrl: '' }

let previous: { resetCloud: () => void } | null = null
async function load() {
  // Listeners from an earlier test's copy of the app stay on the window; empty that copy so it does nothing.
  previous?.resetCloud()
  vi.resetModules()
  const cloud = await import('../src/cloud/workspace')
  previous = cloud
  const account = await import('../src/cloud/account')
  cloud.startCloud()
  return { cloud, account }
}
const state = (cloud: Awaited<ReturnType<typeof load>>['cloud'], id = 'r1') => cloud.getCloud().robots.find((r) => r.id === id)!
const release = () => {
  let open!: () => void
  const gate = new Promise<void>((resolve) => (open = resolve))
  return { gate, open }
}

describe('cloud workspace store', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('golden-workshop.account', JSON.stringify(ME))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('loads the robots and settings of the personal workspace and keeps nothing on the device', async () => {
    const world = service()
    world.prefs = { robotMassUnit: 'lb' }
    const { cloud } = await load()
    await cloud.refresh()
    expect(cloud.getCloud()).toMatchObject({ phase: 'ready', workspaceId: 'w1', settings: { currency: 'USD', robotMassUnit: 'lb' } })
    expect(state(cloud).name).toBe('First')
    cloud.edit('r1', { notes: 'secret notes text' })
    await cloud.flush('r1')
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret notes text')
  })

  describe('automatic saving', () => {
    it('sends typed notes after a pause with the version the person saw, and shows each state', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      cloud.edit('r1', { notes: 'a' })
      cloud.edit('r1', { notes: 'ab' })
      expect(state(cloud)).toMatchObject({ notes: 'ab', save: 'unsaved' })
      expect(world.patches).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(1600)
      expect(world.patches).toEqual([{ id: 'r1', version: 1, changes: { notes: 'ab' } }])
      expect(state(cloud)).toMatchObject({ notes: 'ab', version: 2 })
      expect(state(cloud).save).toBeUndefined()
      expect(cloud.getCloud().unsaved).toBe(0)
      expect(cloud.getCloud().lastSavedAt).not.toBeNull()
    })

    it('keeps text typed while a save is in flight, and sends it next with the version the first save returned', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const { gate, open } = release()
      world.hold = gate
      cloud.edit('r1', { notes: 'one' })
      const first = cloud.flush('r1')
      await vi.waitFor(() => expect(state(cloud).save).toBe('saving'))
      cloud.edit('r1', { notes: 'one two' })
      world.hold = null
      open()
      await first
      await vi.waitFor(() => expect(world.patches).toHaveLength(2))
      await vi.waitFor(() => expect(cloud.getCloud().unsaved).toBe(0))
      expect(world.patches.map((p) => [p.version, p.changes.notes])).toEqual([[1, 'one'], [2, 'one two']])
      expect(world.robots.get('r1')!.notes).toBe('one two')
      expect(state(cloud).notes).toBe('one two')
    })

    it('never lets a response overwrite text that is still pending', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const { gate, open } = release()
      world.hold = gate
      cloud.edit('r1', { notes: 'first' })
      const first = cloud.flush('r1')
      await vi.waitFor(() => expect(state(cloud).save).toBe('saving'))
      cloud.edit('r1', { notes: 'first and more' })
      expect(state(cloud).notes).toBe('first and more')
      world.hold = new Promise(() => undefined) // the second save never completes in this test
      open()
      await first
      expect(state(cloud).notes).toBe('first and more')
    })

    it('keeps typed text when the person leaves the page and comes back', async () => {
      const world = service()
      world.down = false
      const { cloud } = await load()
      await cloud.refresh()
      world.down = true
      cloud.edit('r1', { notes: 'typed before leaving' })
      await cloud.flush('r1')
      expect(state(cloud)).toMatchObject({ notes: 'typed before leaving', save: 'failed' })
      // A new screen reads the same store: nothing was held in the page.
      expect(cloud.getCloud().robots.find((r) => r.id === 'r1')?.notes).toBe('typed before leaving')
    })

    it('tells the browser to warn before closing while input is unsaved', async () => {
      service()
      const { cloud } = await load()
      await cloud.refresh()
      const quiet = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(quiet)
      expect(quiet.defaultPrevented).toBe(false)
      cloud.edit('r1', { notes: 'x' })
      const warned = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(warned)
      expect(warned.defaultPrevented).toBe(true)
    })

    it('sends pending input when the page is hidden', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      cloud.edit('r1', { notes: 'hide me' })
      window.dispatchEvent(new Event('pagehide'))
      await vi.waitFor(() => expect(world.robots.get('r1')!.notes).toBe('hide me'))
    })
  })

  describe('connection failures', () => {
    it('marks the save failed, keeps the input, pauses editing, and sends it again when the connection returns', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.down = true
      cloud.edit('r1', { notes: 'offline words' })
      await cloud.flush('r1')
      expect(cloud.getCloud()).toMatchObject({ connection: 'disconnected', unsaved: 1 })
      expect(state(cloud)).toMatchObject({ notes: 'offline words', save: 'failed' })
      expect(cloud.canEdit(cloud.getCloud())).toBe(false)
      // Edits are refused while disconnected, and nothing already typed is touched.
      cloud.edit('r1', { notes: 'more' })
      expect(state(cloud).notes).toBe('offline words')
      await expect(cloud.save('r1', { name: 'Nope' })).rejects.toMatchObject({ code: 'OFFLINE' })
      await expect(cloud.createRobot(input)).rejects.toMatchObject({ code: 'OFFLINE' })

      world.down = false
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(world.robots.get('r1')!.notes).toBe('offline words'))
      await vi.waitFor(() => expect(cloud.getCloud()).toMatchObject({ connection: 'online', unsaved: 0 }))
      expect(cloud.canEdit(cloud.getCloud())).toBe(true)
    })

    it('treats the browser going offline as disconnected before any request fails', async () => {
      service()
      const { cloud } = await load()
      await cloud.refresh()
      window.dispatchEvent(new Event('offline'))
      expect(cloud.getCloud().connection).toBe('disconnected')
      expect(cloud.canEdit(cloud.getCloud())).toBe(false)
    })

    it('opens as unavailable when the service cannot be reached, and loads on Try again', async () => {
      const world = service()
      world.down = true
      const { cloud } = await load()
      await cloud.refresh()
      expect(cloud.getCloud()).toMatchObject({ phase: 'unavailable' })
      expect(cloud.getCloud().problem).toContain('disconnected')
      world.down = false
      await cloud.reconnect()
      expect(cloud.getCloud().phase).toBe('ready')
    })

    it('keeps a form\'s save failing quietly: the error is thrown to the form, which keeps its own input', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.down = true
      await expect(cloud.save('r1', { name: 'Typed in a form' })).rejects.toMatchObject({ code: 'OFFLINE' })
      expect(state(cloud).name).toBe('First')
      expect(cloud.getCloud().unsaved).toBe(0)
      world.down = false
      await cloud.reconnect()
      await cloud.save('r1', { name: 'Typed in a form' }) // the same input, sent again
      expect(world.robots.get('r1')!.name).toBe('Typed in a form')
    })
  })

  describe('session expiry', () => {
    it('keeps input when the session ends, and sends it after signing in again', async () => {
      const world = service()
      const { cloud, account } = await load()
      await account.refreshAccount()
      await cloud.refresh()
      world.session = null
      cloud.edit('r1', { notes: 'written as the session ended' })
      await cloud.flush('r1')
      await vi.waitFor(() => expect(cloud.getCloud().sessionEnded).toBe(true))
      expect(state(cloud)).toMatchObject({ notes: 'written as the session ended', save: 'failed' })
      expect(cloud.canEdit(cloud.getCloud())).toBe(false)
      expect(world.robots.get('r1')!.notes).toBe('')

      await vi.waitFor(() => expect(account.getAccountState().kind).toBe('session-ended'))
      world.session = ME // the person signs in again
      await account.refreshAccount()
      await vi.waitFor(() => expect(world.robots.get('r1')!.notes).toBe('written as the session ended'))
      await vi.waitFor(() => expect(cloud.getCloud()).toMatchObject({ sessionEnded: false, unsaved: 0 }))
    })

    it('refuses to sign in as someone else while input is unsaved', async () => {
      const world = service()
      const { cloud, account } = await load()
      await account.refreshAccount()
      await cloud.refresh()
      world.down = true
      cloud.edit('r1', { notes: 'mine' })
      await cloud.flush('r1')
      await expect(account.signIn('other@example.com', 'whatever-password')).rejects.toMatchObject({ code: 'REFUSED' })
      cloud.discardUnsaved()
      expect(cloud.hasUnsaved()).toBe(false)
    })
  })

  describe('version checks', () => {
    it('reports a change made elsewhere, keeps the person\'s text, and never overwrites', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.elsewhere('r1', { notes: 'from the other device' })
      cloud.edit('r1', { notes: 'from this tab' })
      await cloud.flush('r1')
      expect(state(cloud)).toMatchObject({ save: 'conflict', notes: 'from this tab' })
      expect(state(cloud).saveError).toContain('changed on another device')
      expect(world.robots.get('r1')!.notes).toBe('from the other device')
    })

    it('"Use the latest" drops the unsaved edit and shows the stored record', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.elsewhere('r1', { notes: 'from the other device' })
      cloud.edit('r1', { notes: 'from this tab' })
      await cloud.flush('r1')
      cloud.takeLatest('r1')
      expect(state(cloud)).toMatchObject({ notes: 'from the other device', version: 2 })
      expect(state(cloud).save).toBeUndefined()
    })

    it('"Save mine over it" sends the latest version, and checks again if the record moved once more', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.elsewhere('r1', { notes: 'theirs' }) // version 2
      cloud.edit('r1', { notes: 'mine' })
      await cloud.flush('r1')
      expect(state(cloud).save).toBe('conflict')

      world.elsewhere('r1', { name: 'Renamed too' }) // version 3 appears while the person decides
      world.patches.length = 0
      cloud.saveMineOverIt('r1')
      await vi.waitFor(() => expect(world.patches).toHaveLength(1))
      expect(world.patches[0]).toMatchObject({ version: 2 }) // the latest it knew of, not an unconditional write
      await vi.waitFor(() => expect(state(cloud).save).toBe('conflict'))
      expect(state(cloud).saveError).toContain('changed again')
      expect(world.robots.get('r1')).toMatchObject({ notes: 'theirs', name: 'Renamed too', version: 3 })

      cloud.saveMineOverIt('r1')
      await vi.waitFor(() => expect(cloud.getCloud().unsaved).toBe(0))
      expect(world.patches.at(-1)).toMatchObject({ version: 3 })
      expect(world.robots.get('r1')).toMatchObject({ notes: 'mine', name: 'Renamed too', version: 4 })
    })

    it('does not treat this tab\'s own saves as conflicts', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      // A form was opened when the robot was at version 1; notes autosaved twice since.
      cloud.edit('r1', { notes: 'a' })
      await cloud.flush('r1')
      cloud.edit('r1', { notes: 'ab' })
      await cloud.flush('r1')
      expect(world.robots.get('r1')!.version).toBe(3)
      const saved = await cloud.save('r1', { name: 'From the form' }, 1)
      expect(saved).toMatchObject({ name: 'From the form', notes: 'ab', version: 4 })
    })

    it('a form save against an old version throws a conflict carrying the latest record', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.elsewhere('r1', { name: 'Elsewhere' })
      const failure = await cloud.save('r1', { name: 'Mine' }, 1).catch((e) => e)
      expect(failure).toBeInstanceOf(cloud.ConflictError)
      expect(failure.latest).toMatchObject({ name: 'Elsewhere', version: 2 })
      expect(state(cloud).name).toBe('Elsewhere')
      // Save mine over it from a form: the latest version is sent, and the server checks it again.
      expect(await cloud.save('r1', { name: 'Mine' }, failure.latest.version)).toMatchObject({ name: 'Mine', version: 3 })
    })

    it('serialises saves for one record, in order', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const results = await Promise.all([cloud.save('r1', { name: 'A' }), cloud.save('r1', { description: 'B' }), cloud.save('r1', { cadUrl: 'https://x.test' })])
      expect(results.map((r) => r.version)).toEqual([2, 3, 4])
      expect(world.patches.map((p) => p.version)).toEqual([1, 2, 3])
    })
  })

  describe('creating, deleting and refreshing', () => {
    it('a retry after a lost answer reuses the same id, so no second robot exists', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const id = crypto.randomUUID()
      world.loseNextAnswer = true
      await expect(cloud.createRobot(input, id)).rejects.toMatchObject({ code: 'OFFLINE' })
      expect(world.robots.has(id)).toBe(true) // the service did store it
      await cloud.reconnect()
      await cloud.createRobot(input, id)
      expect([...world.robots.keys()].filter((k) => k === id)).toHaveLength(1)
      expect(cloud.getCloud().robots.filter((r) => r.id === id)).toHaveLength(1)
    })

    it('duplicates with a new id and a copy name, and trash and restore are updates', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const copy = await cloud.duplicateRobot('r1')
      expect(world.robots.get(copy)).toMatchObject({ name: 'First (copy)' })
      await cloud.save('r1', { deletedAt: '2026-02-01T00:00:00.000Z' })
      expect(state(cloud).deletedAt).not.toBeNull()
      await cloud.save('r1', { deletedAt: null })
      expect(state(cloud).deletedAt).toBeNull()
    })

    it('deletes for good with the current version, and reports a conflict instead', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      world.elsewhere('r1', { deletedAt: '2026-02-01T00:00:00.000Z' })
      await expect(cloud.deleteRobotForever('r1')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
      expect(world.robots.has('r1')).toBe(true)
      await cloud.deleteRobotForever('r1')
      expect(world.robots.has('r1')).toBe(false)
      expect(cloud.getCloud().robots.find((r) => r.id === 'r1')).toBeUndefined()
    })

    it('a refresh never brings back an older record and never drops a robot created after it began', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const { gate, open } = release()
      world.holdList = gate
      const slow = cloud.refresh() // reads version 1 of r1 and no new robot, then waits
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
      const id = await cloud.createRobot(input)
      world.holdList = null
      await cloud.save('r1', { name: 'Saved meanwhile' })
      open()
      await slow
      await vi.waitFor(() => expect(cloud.getCloud().phase).toBe('ready'))
      expect(state(cloud)).toMatchObject({ name: 'Saved meanwhile', version: 2 })
      expect(cloud.getCloud().robots.some((r) => r.id === id)).toBe(true)
    })

    it('drops everything when the person signs out', async () => {
      service()
      const { cloud, account } = await load()
      await account.refreshAccount()
      await cloud.refresh()
      await account.signOut()
      expect(cloud.getCloud()).toMatchObject({ phase: 'idle', robots: [], settings: null })
    })
  })

  describe('settings and copying', () => {
    it('saves units to the account and currency to the workspace, and reloads on a conflict', async () => {
      const world = service()
      const { cloud } = await load()
      await cloud.refresh()
      const patches: string[] = []
      const inner = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>
      vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => {
        if (i?.method === 'PATCH' && String(u).endsWith('/v1/me')) {
          patches.push(String(i.body))
          world.prefs = { ...world.prefs, ...JSON.parse(String(i.body)).preferences }
          return new Response(JSON.stringify({}), { status: 200 })
        }
        if (i?.method === 'PATCH' && String(u).endsWith('/settings')) {
          const body = JSON.parse(String(i.body)) as { version: number; changes: Record<string, unknown> }
          if (body.version !== world.settings.version) return new Response(JSON.stringify({ code: 'VERSION_CONFLICT', error: 'x', current: world.settings }), { status: 409 })
          world.settings = { ...world.settings, ...body.changes, version: world.settings.version + 1 }
          return new Response(JSON.stringify(world.settings), { status: 200 })
        }
        return inner(u, i)
      }))
      await cloud.saveSettings({ lengthUnit: 'in', currency: 'EUR' })
      expect(patches).toHaveLength(1)
      expect(world.settings).toMatchObject({ currency: 'EUR', version: 2 })
      expect(cloud.getCloud().settings).toMatchObject({ lengthUnit: 'in', currency: 'EUR' })
      world.settings = { ...world.settings, currency: 'GBP', version: 3 }
      await expect(cloud.saveSettings({ currency: 'JPY' })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
      expect(cloud.getCloud().settings?.currency).toBe('GBP')
    })
  })
})

import type { Page } from '@playwright/test'
import { batchPatchBody, createBody, patchBody } from '../functions/api/bom'

export const API = 'https://api.goldlakerobotics.com'
export const ORIGIN = 'http://localhost:4173'
export const ME = { id: 'u1', email: 'alice@example.com', name: 'Alice' }
export const jwt = () => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url')}.s`
export type Rec = Record<string, unknown> & { id: string; version: number }

/** A pretend cloud service that keeps versions the way the real one does. The real one is tested in tests/api. */
export async function mockCloud(page: Page) {
  const world = {
    session: ME as typeof ME | null,
    offline: false,
    robots: new Map<string, Rec>(),
    settings: { currency: 'GBP', weightClasses: [] as unknown[], version: 1 },
    pictures: new Map<string, Buffer>(),
    failUpload: false,
    /** BOM lines of every robot, by line id. */
    bom: new Map<string, Rec>(),
    /** Every request that changed a BOM, for checking what was sent. */
    bomRequests: [] as string[],
    failBom: false,
  }
  const robot = (body: Record<string, unknown>): Rec => ({
    description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept', cadUrl: '', notes: '', coverImageId: null,
    archivedAt: null, deletedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...body, version: 1,
  } as unknown as Rec)
  await page.addInitScript((me) => localStorage.setItem('golden-workshop.account', JSON.stringify(me)), ME)
  await page.route(`${API}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const isJson = request.headers()['content-type']?.includes('json') && request.postData()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = isJson ? (JSON.parse(request.postData()!) as Record<string, any>) : {}
    const cors = { 'access-control-allow-origin': ORIGIN, 'access-control-allow-credentials': 'true' }
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: cors })
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE' } })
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
    const picture = /^\/v1\/workspaces\/w1\/images\/([^/]+)$/.exec(url.pathname)
    if (picture) {
      const bytes = world.pictures.get(picture[1]!)
      return bytes ? route.fulfill({ status: 200, contentType: 'image/webp', body: bytes, headers: cors }) : json({ code: 'NOT_FOUND' }, 404)
    }
    const cover = /^\/v1\/workspaces\/w1\/robots\/([^/]+)\/cover$/.exec(url.pathname)
    if (cover) {
      const current = world.robots.get(cover[1]!)
      if (!current) return json({ code: 'NOT_FOUND' }, 404)
      const image = request.method() === 'PUT' ? url.searchParams.get('image')! : null
      if (current.coverImageId === image) return json(current)
      if (current.version !== Number(url.searchParams.get('version')))
        return json({ error: 'This robot was changed on another device or tab.', code: 'VERSION_CONFLICT', current }, 409)
      if (image && world.failUpload) return json({ error: 'The picture could not be stored. Try again.', code: 'STORAGE' }, 502)
      world.pictures.delete(current.coverImageId as string)
      if (image) world.pictures.set(image, request.postDataBuffer()!)
      const next = { ...current, coverImageId: image, version: current.version + 1 }
      world.robots.set(current.id, next)
      return json(next)
    }
    const bomOf = (robotId: string) => [...world.bom.values()].filter((l) => l.robotId === robotId)
    const bom = /^\/v1\/workspaces\/w1\/robots\/([^/]+)\/bom(?:\/([^/]+))?$/.exec(url.pathname)
    if (bom) {
      const [, robotId, lineId] = bom as unknown as [string, string, string | undefined]
      if (!world.robots.has(robotId)) return json({ code: 'NOT_FOUND' }, 404)
      if (request.method() !== 'GET') world.bomRequests.push(`${request.method()} ${lineId ? 'line' : 'robot'}`)
      if (request.method() === 'GET') return json({ lines: bomOf(robotId).sort((a, b) => (a.position as number) - (b.position as number)) })
      if (world.failBom) return json({ error: 'The service is not answering.', code: 'SERVER' }, 500)
      const conflict = (current: Rec) => json({ error: 'This line was changed on another device or tab.', code: 'VERSION_CONFLICT', current }, 409)
      // The same rules as the real service, so a request it would refuse fails here too.
      const check = request.method() === 'POST' ? createBody : lineId ? patchBody : batchPatchBody
      if (request.method() !== 'DELETE' && !check.safeParse(body).success) return json({ error: 'That request is not valid.', code: 'INVALID' }, 400)
      if (request.method() === 'POST') {
        const made: Rec[] = []
        for (const line of body.lines as Rec[]) {
          const known = world.bom.get(line.id)
          if (known) made.push(known)
          else {
            const row = { ...line, robotId, version: 1 } as Rec
            world.bom.set(row.id, row)
            made.push(row)
          }
        }
        return json({ lines: made }, 201)
      }
      if (request.method() === 'PATCH') {
        const items = lineId ? [{ id: lineId, version: body.version, changes: body.changes }] : (body.items as { id: string; version: number; changes: object }[])
        for (const item of items) {
          const current = world.bom.get(item.id)
          if (!current) return json({ code: 'NOT_FOUND' }, 404)
          if (current.version !== item.version) return conflict(current)
        }
        const next = items.map((item) => {
          const row = { ...world.bom.get(item.id)!, ...item.changes, version: world.bom.get(item.id)!.version + 1 } as Rec
          world.bom.set(row.id, row)
          return row
        })
        return json(lineId ? next[0] : { lines: next })
      }
      if (request.method() === 'DELETE') {
        const current = world.bom.get(lineId!)
        if (!current) return json({ ok: true })
        if (current.version !== Number(url.searchParams.get('version'))) return conflict(current)
        const gone = new Set([lineId!])
        for (let grew = true; grew; ) {
          grew = false
          for (const l of world.bom.values()) {
            if (l.parentId && gone.has(l.parentId as string) && !gone.has(l.id)) {
              gone.add(l.id)
              grew = true
            }
          }
        }
        for (const id of gone) world.bom.delete(id)
        return json({ ok: true })
      }
    }
    if (key === 'GET /v1/workspaces/w1/bom') return json({ lines: [...world.bom.values()], next: null })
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
    seedLine: (robotId: string, id: string, fields: Record<string, unknown>) =>
      world.bom.set(id, { id, robotId, parentId: null, position: world.bom.size + 1, kind: 'cots', name: id, partNumber: '', manufacturer: '', category: '', supplier: '', material: '', method: '', productUrl: '', cadUrl: '', quantity: 1, spareQuantity: 0, optional: false, included: false, estimatedMassKg: null, measuredMassKg: null, price: null, unitsPerPack: 1, paid: null, componentRef: null, attributes: [], notes: '', ...fields, version: 1 } as Rec),
    elsewhereLine: (id: string, changes: Record<string, unknown>) => {
      const l = world.bom.get(id)!
      world.bom.set(id, { ...l, ...changes, version: l.version + 1 })
    },
    elsewhere: (id: string, changes: Record<string, unknown>) => {
      const r = world.robots.get(id)!
      world.robots.set(id, { ...r, ...changes, version: r.version + 1 })
    },
  })
}


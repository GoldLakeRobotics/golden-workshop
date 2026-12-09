// @vitest-environment node
// The scheduled deletion job against a real queue and a pretend Neon API: success, repeats, failures, retries and alarms.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { MAX_ATTEMPTS, processDeletions, STALE_HOURS, type Neon } from '../../db/process-deletions.ts'
import { createTestDatabase, hasDatabase, type TestDatabase } from './harness.ts'

const KEY = 'napi_test_key_that_must_never_be_stored'
const neon: Neon = { apiKey: KEY, projectId: 'proj-1', branchId: 'br-1', baseUrl: 'https://neon.test/api/v2' }

/** Answers like Neon's API, from a script: user id -> status (or an Error to throw). */
function fakeNeon(script: Record<string, number | Error | { status: number; body: string }>) {
  const requests: { url: string; method: string; auth: string | null }[] = []
  const impl = async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization') })
    const user = decodeURIComponent(String(url).split('/').at(-1)!)
    const answer = script[user] ?? 200
    if (answer instanceof Error) throw answer
    if (typeof answer === 'number') return new Response(answer === 204 ? null : '{}', { status: answer })
    return new Response(answer.body, { status: answer.status })
  }
  return { requests, fetch: impl as typeof fetch }
}

describe.skipIf(!hasDatabase)('account deletion job', () => {
  let db: TestDatabase
  const entry = async (id: string) => (await db.owner.query('SELECT * FROM app.deletion_queue WHERE user_id = $1', [id])).rows[0]
  const queue = async (id: string, hoursAgo = 1) => {
    await db.owner.query("INSERT INTO app.profiles (user_id, status) VALUES ($1, 'deleted') ON CONFLICT DO NOTHING", [id])
    await db.owner.query("INSERT INTO app.deletion_queue (user_id, requested_at) VALUES ($1, now() - $2 * interval '1 hour')", [id, hoursAgo])
  }
  const makeDue = (id: string) => db.owner.query("UPDATE app.deletion_queue SET next_attempt_at = now() - interval '1 minute' WHERE user_id = $1", [id])

  beforeAll(async () => {
    db = await createTestDatabase()
  })
  afterAll(async () => db?.close())
  beforeEach(async () => {
    await db.owner.query('DELETE FROM app.deletion_queue')
    await db.owner.query("DELETE FROM app.profiles WHERE status = 'deleted'")
  })

  it('removes the sign-in with a bearer key, then marks the entry done', async () => {
    await queue('d1')
    const neonApi = fakeNeon({ d1: 204 })
    const out = await processDeletions(db.deleter, neon, neonApi.fetch)
    expect(out.deleted).toEqual(['d1'])
    expect(neonApi.requests).toEqual([{ url: 'https://neon.test/api/v2/projects/proj-1/branches/br-1/auth/users/d1', method: 'DELETE', auth: `Bearer ${KEY}` }])
    expect(await entry('d1')).toMatchObject({ state: 'done', attempts: 0, last_error: null })
    expect(out.alarms).toEqual([])
  })

  it('treats a sign-in that is already gone as success, so repeating a run is harmless', async () => {
    await queue('d2')
    const out = await processDeletions(db.deleter, neon, fakeNeon({ d2: 404 }).fetch)
    expect(out.deleted).toEqual(['d2'])
    expect((await entry('d2')).state).toBe('done')
    const again = fakeNeon({})
    expect((await processDeletions(db.deleter, neon, again.fetch)).deleted).toEqual([])
    expect(again.requests).toEqual([])
  })

  it('keeps going after a failure, records it, and retries later until it works', async () => {
    await queue('ok-1')
    await queue('bad')
    await queue('ok-2')
    const first = await processDeletions(db.deleter, neon, fakeNeon({ bad: { status: 503, body: 'upstream down' } }).fetch)
    expect(first.deleted.sort()).toEqual(['ok-1', 'ok-2'])
    expect(first.failed).toEqual([{ user: 'bad', reason: 'Neon answered 503: upstream down' }])
    expect(await entry('bad')).toMatchObject({ state: 'pending', attempts: 1, last_error: 'Neon answered 503: upstream down' })
    // Not due again straight away.
    const idle = fakeNeon({})
    expect((await processDeletions(db.deleter, neon, idle.fetch)).deleted).toEqual([])
    expect(idle.requests).toEqual([])
    // Later it is due, and now Neon answers.
    await makeDue('bad')
    const second = await processDeletions(db.deleter, neon, fakeNeon({}).fetch)
    expect(second.deleted).toEqual(['bad'])
    expect(await entry('bad')).toMatchObject({ state: 'done', attempts: 1, last_error: null })
  })

  it('survives a network error and a refused key', async () => {
    await queue('net')
    await queue('key')
    const out = await processDeletions(db.deleter, neon, fakeNeon({ net: new Error('getaddrinfo ENOTFOUND console.neon.tech'), key: { status: 401, body: '{"message":"unauthorized"}' } }).fetch)
    expect(out.deleted).toEqual([])
    expect((await entry('net')).last_error).toContain('ENOTFOUND')
    expect((await entry('key')).last_error).toContain('401')
    expect((await entry('net')).state).toBe('pending')
  })

  it('never stores the key, even when the server repeats it back', async () => {
    await queue('echo')
    await processDeletions(db.deleter, neon, fakeNeon({ echo: { status: 400, body: `bad header Bearer ${KEY}` } }).fetch)
    const stored = String((await entry('echo')).last_error)
    expect(stored).not.toContain(KEY)
    expect(stored).toContain('***')
  })

  it('records, rather than hides, a job that has no key yet, and does nothing when nobody is waiting', async () => {
    const idle = await processDeletions(db.deleter, { ...neon, apiKey: '' }, fakeNeon({}).fetch)
    expect(idle.deleted).toEqual([])
    expect(idle.alarms).toEqual([])
    await queue('nokey')
    const out = await processDeletions(db.deleter, { ...neon, apiKey: '' }, fakeNeon({}).fetch)
    expect(out.failed).toEqual([{ user: 'nokey', reason: 'The Neon key or project is not configured for this job.' }])
    expect((await entry('nokey')).state).toBe('pending')
  })

  it('raises the alarm for an entry that has waited too long', async () => {
    await queue('old', STALE_HOURS + 5)
    const out = await processDeletions(db.deleter, neon, fakeNeon({ old: 500 }).fetch)
    expect(out.alarms).toEqual([expect.stringContaining('has waited')])
    expect(Number(out.report.oldest_pending_hours)).toBeGreaterThan(STALE_HOURS)
  })

  it('raises the alarm after repeated failures, and not before', async () => {
    await queue('stubborn')
    let last = await processDeletions(db.deleter, neon, fakeNeon({ stubborn: 500 }).fetch)
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      expect(last.alarms, `after ${i} failures`).toEqual([])
      await makeDue('stubborn')
      last = await processDeletions(db.deleter, neon, fakeNeon({ stubborn: 500 }).fetch)
    }
    expect(last.alarms).toEqual([expect.stringContaining(`failed ${MAX_ATTEMPTS} times`)])
    // It is never abandoned: when Neon recovers it still completes.
    await makeDue('stubborn')
    expect((await processDeletions(db.deleter, neon, fakeNeon({}).fetch)).deleted).toEqual(['stubborn'])
  })

  it('does not run twice over the same entry at once', async () => {
    await queue('race')
    const slow = fakeNeon({})
    const [a, b] = await Promise.all([processDeletions(db.deleter, neon, slow.fetch), processDeletions(db.deleter, neon, slow.fetch)])
    expect(a.deleted.length + b.deleted.length).toBe(1)
    expect(slow.requests).toHaveLength(1)
  })

  it('purges old finished entries as part of every run', async () => {
    await queue('finished')
    await processDeletions(db.deleter, neon, fakeNeon({}).fetch)
    await db.owner.query("UPDATE app.deletion_queue SET completed_at = now() - interval '100 days' WHERE user_id = 'finished'")
    const out = await processDeletions(db.deleter, neon, fakeNeon({}).fetch)
    expect(out.purged).toBe(1)
    expect(await entry('finished')).toBeUndefined()
  })
})

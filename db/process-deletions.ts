// The scheduled account-deletion job (specification section 22). For every account that asked to be deleted, it removes
// the sign-in with Neon's management API, which the public API function is never trusted with.
//   DELETION_DATABASE_URL  connection string of the role `app_deleter`, which can call five functions and nothing else
//   NEON_API_KEY           a project-scoped Neon key, kept only in a protected GitHub environment
//   NEON_PROJECT_ID, NEON_BRANCH_ID  the project and branch that hold the sign-in users
// It exits with an error, which emails the repository owner, when work is stuck.
import { fileURLToPath } from 'node:url'
import pg from 'pg'

export interface Neon {
  apiKey: string
  projectId: string
  branchId: string
  /** Defaults to Neon's management API. */
  baseUrl?: string
}
export interface Report {
  pending: number
  done: number
  retrying: number
  oldest_pending_hours: string
  most_attempts: number
}
export interface Outcome {
  deleted: string[]
  failed: { user: string; reason: string }[]
  purged: number
  report: Report
  /** Reasons to fail the run loudly. Empty when everything is on schedule. */
  alarms: string[]
}

/** An entry waiting longer than this, or tried this many times, means somebody should look. */
export const STALE_HOURS = 48
export const MAX_ATTEMPTS = 5

/** Asks Neon to delete one sign-in user. "Already gone" counts as success, so a repeat is harmless. */
async function removeSignIn(user: string, neon: Neon, fetchApi: typeof fetch): Promise<void> {
  if (!neon.apiKey || !neon.projectId || !neon.branchId) throw new Error('The Neon key or project is not configured for this job.')
  const url = `${neon.baseUrl ?? 'https://console.neon.tech/api/v2'}/projects/${encodeURIComponent(neon.projectId)}/branches/${encodeURIComponent(neon.branchId)}/auth/users/${encodeURIComponent(user)}`
  const response = await fetchApi(url, { method: 'DELETE', headers: { authorization: `Bearer ${neon.apiKey}`, accept: 'application/json' } })
  if (response.ok || response.status === 404) return
  throw new Error(`Neon answered ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`)
}

export async function processDeletions(
  db: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  neon: Neon,
  fetchApi: typeof fetch = fetch,
  batch = 50,
): Promise<Outcome> {
  const purged = Number((await db.query('SELECT app.deletion_purge() AS n')).rows[0]?.n ?? 0)
  const due = (await db.query('SELECT user_id FROM app.deletion_claim($1)', [batch])).rows.map((r) => String(r.user_id))
  const deleted: string[] = []
  const failed: Outcome['failed'] = []
  for (const user of due) {
    try {
      await removeSignIn(user, neon, fetchApi)
      await db.query('SELECT app.deletion_done($1)', [user])
      deleted.push(user)
    } catch (error) {
      // Never store the key, even if a server echoes it back.
      const text = error instanceof Error ? error.message : String(error)
      const reason = neon.apiKey ? text.split(neon.apiKey).join('***') : text
      await db.query('SELECT app.deletion_failed($1, $2)', [user, reason])
      failed.push({ user, reason })
    }
  }
  const report = (await db.query('SELECT * FROM app.deletion_report()')).rows[0] as unknown as Report
  const alarms: string[] = []
  if (Number(report.oldest_pending_hours) > STALE_HOURS) alarms.push(`A deletion has waited ${report.oldest_pending_hours} hours (limit ${STALE_HOURS}).`)
  if (report.most_attempts >= MAX_ATTEMPTS) alarms.push(`A deletion has failed ${report.most_attempts} times (limit ${MAX_ATTEMPTS - 1}).`)
  return { deleted, failed, purged, report, alarms }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (name: string) => process.env[name] || (() => { throw new Error(`Missing ${name}`) })()
  const db = new pg.Client({ connectionString: need('DELETION_DATABASE_URL').replace('sslmode=require', 'sslmode=verify-full') })
  await db.connect()
  try {
    // A missing key is not an error while nobody has asked for deletion; it fails each waiting entry, which raises the alarm.
    const env = process.env
    const out = await processDeletions(db, { apiKey: env.NEON_API_KEY ?? '', projectId: env.NEON_PROJECT_ID ?? '', branchId: env.NEON_BRANCH_ID ?? '' })
    console.log(`Removed ${out.deleted.length} sign-in(s); ${out.failed.length} failed and will be retried; purged ${out.purged} old record(s).`)
    for (const f of out.failed) console.log(`  failed: ${f.reason}`)
    console.log(`Queue: ${out.report.pending} waiting (${out.report.retrying} retrying), ${out.report.done} finished; oldest waiting ${out.report.oldest_pending_hours} h.`)
    if (out.alarms.length) {
      for (const alarm of out.alarms) console.error(`ALARM: ${alarm}`)
      process.exitCode = 1
    }
  } finally {
    await db.end()
  }
}

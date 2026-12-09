// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { findSecrets } from '../scripts/scan.ts'

// The samples are assembled from pieces, so that this file itself never holds something that looks like a real secret.
const join = (...parts: string[]) => parts.join('')

describe('secret scan (E12)', () => {
  it.each([
    ['database connection string with a password', join('postgres', '://user:', 'hunter2hunter2', '@ep-example.neon.tech/db')],
    ['database connection string with a password', join('postgresql', '://app_api:', 'abc123', '@host/db?sslmode=require')],
    ['Neon API key', join('na', 'pi_', 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2')],
    ['Neon database password', join('np', 'g_', 'AbCdEf123456')],
    ['AWS access key', join('AK', 'IA', 'ABCDEFGHIJKLMNOP')],
    ['private key', join('-----BEGIN ', 'PRIVATE KEY-----')],
    ['GitHub token', join('gh', 'p_', 'a'.repeat(36))],
    ['Cloudflare token', join('cf', 'ut_', 'a'.repeat(30))],
    ['server-only setting name', join('APP_', 'DATABASE_URL', '=x')],
  ])('finds a %s', (kind, sample) => {
    expect(findSecrets(`var a = "${sample}"`)).toContain(kind)
  })

  it('does not flag ordinary text, addresses or database words', () => {
    const text = 'Connect to https://api.goldlakerobotics.com with postgres knowledge. user:password format. npg is short. AKIA alone.'
    expect(findSecrets(text)).toEqual([])
  })
})

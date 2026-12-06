import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { MovedNotice, movedTarget } from '../src/components/MovedNotice'

const here = 'https://goldlakerobotics.github.io'
const show = (target: string) => render(<MemoryRouter><MovedNotice target={target} here={here} /></MemoryRouter>)

describe('moved notice', () => {
  it('shows nothing when no new address is set', () => {
    show('')
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('shows nothing on the new address itself', () => {
    show(here)
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('points to the new address and to Settings for the backup', () => {
    show('https://app.example.com')
    expect(screen.getByRole('link', { name: /Open app.example.com/ }).getAttribute('href')).toBe('https://app.example.com/')
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings')
  })
  it('ignores addresses that are not http or https', () => {
    expect(movedTarget('javascript:alert(1)', here)).toBeNull()
    expect(movedTarget('not a url', here)).toBeNull()
  })
})

describe('page', () => {
  it('has no inline script, so a strict content security policy can apply', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/)
  })
})

describe('security headers', () => {
  it('allow only the app and the API, and reject anything else', async () => {
    // @ts-expect-error plain JavaScript build script
    const { buildHeaders } = await import('../scripts/headers.mjs')
    const text = buildHeaders('https://api.example.com') as string
    expect(text).toContain("connect-src 'self' https://api.example.com;")
    expect(text).toContain("script-src 'self';")
    expect(text).not.toContain('unsafe-eval')
    expect(() => buildHeaders('http://api.example.com')).toThrow()
    expect(() => buildHeaders('https://api.example.com/path')).toThrow()
  })
})

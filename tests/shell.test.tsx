import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COPYRIGHT_HOLDER } from '../src/app/config'
import { isDark, readPreference, THEME_KEY } from '../src/app/theme'
import { UpdateBanner } from '../src/components/UpdateBanner'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('theme', () => {
  it('falls back to the system for missing or unknown values', () => {
    expect(readPreference()).toBe('system')
    localStorage.setItem(THEME_KEY, 'purple')
    expect(readPreference()).toBe('system')
    localStorage.setItem(THEME_KEY, 'dark')
    expect(readPreference()).toBe('dark')
  })

  it('resolves the preference', () => {
    expect(isDark('system', true)).toBe(true)
    expect(isDark('system', false)).toBe(false)
    expect(isDark('light', true)).toBe(false)
    expect(isDark('dark', false)).toBe(true)
  })

  it('uses the same storage key before first paint', () => {
    expect(readFileSync('public/theme-init.js', 'utf8')).toContain(THEME_KEY)
    expect(readFileSync('index.html', 'utf8')).toContain('theme-init.js')
  })
})

describe('licence', () => {
  it('names the configured copyright holder', () => {
    expect(readFileSync('LICENSE', 'utf8')).toContain(COPYRIGHT_HOLDER)
  })
})

describe('update banner', () => {
  it('is hidden when there is nothing to say', () => {
    render(<UpdateBanner updateAvailable={false} offlineReady={false} onUpdate={vi.fn()} onDismiss={vi.fn()} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('updates only when asked', () => {
    const onUpdate = vi.fn()
    const onDismiss = vi.fn()
    render(<UpdateBanner updateAvailable offlineReady={false} onUpdate={onUpdate} onDismiss={onDismiss} />)
    expect(onUpdate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(onDismiss).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Update and reload' }))
    expect(onUpdate).toHaveBeenCalledOnce()
  })
})

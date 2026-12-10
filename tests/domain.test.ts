import { describe, expect, it } from 'vitest'
import { webpSize } from '../src/domain/image'
import { webp } from './api/storage'
import { convertTotal, currencyForLocale, formatMoney, moneyToText, parseMoney, totalsByCurrency } from '../src/domain/money'
import { copyName, EMPTY_ROBOT, robotInputSchema } from '../src/domain/robot'
import { defaultSettings } from '../src/domain/settings'
import { formatQuantity, fromBase, LENGTH_UNITS, MASS_UNITS, parseAmount, toBase } from '../src/domain/units'

describe('units', () => {
  it('uses exact definitions', () => {
    expect(toBase(1, 'lb')).toBe(0.45359237)
    expect(toBase(16, 'oz')).toBeCloseTo(0.45359237, 12)
    expect(toBase(1, 'in')).toBe(0.0254)
    expect(toBase(1, 'ft')).toBeCloseTo(0.3048, 12)
  })

  it('round-trips within 1e-9 relative', () => {
    for (const unit of [...MASS_UNITS, ...LENGTH_UNITS])
      for (const value of [0.001, 1, 3, 250, 123456.789])
        expect(Math.abs(fromBase(toBase(value, unit), unit) - value) / value).toBeLessThan(1e-9)
  })

  it('formats without float noise and never shows missing as zero', () => {
    expect(formatQuantity(1.36077711, 'lb')).toBe('3 lb')
    expect(formatQuantity(0, 'kg')).toBe('0 kg')
    expect(formatQuantity(null, 'kg')).toBe('Not set')
  })

  it('parses input', () => {
    expect(parseAmount(' 1.5 ')).toBe(1.5)
    expect(parseAmount('.5')).toBe(0.5)
    expect(parseAmount('')).toBeNull()
    for (const bad of ['-1', '1,5', 'abc', '1e3', '.']) expect(parseAmount(bad)).toBeUndefined()
  })
})

describe('money', () => {
  it('parses to whole minor units without floating point error', () => {
    expect(parseMoney('0.29', 'USD')).toEqual({ minor: 29, currency: 'USD' })
    expect(parseMoney('19.9', 'GBP')).toEqual({ minor: 1990, currency: 'GBP' })
    expect(parseMoney('500', 'JPY')).toEqual({ minor: 500, currency: 'JPY' })
    expect(parseMoney('', 'USD')).toBeNull()
    for (const bad of ['1.234', '-1', '1,000', '.', 'x', '99999999999999999']) expect(parseMoney(bad, 'USD')).toBeUndefined()
    expect(parseMoney('1.5', 'JPY')).toBeUndefined()
  })

  it('writes the same text back', () => {
    expect(moneyToText({ minor: 5, currency: 'USD' })).toBe('0.05')
    expect(moneyToText({ minor: 1990, currency: 'GBP' })).toBe('19.90')
    expect(moneyToText({ minor: 500, currency: 'JPY' })).toBe('500')
    expect(formatMoney({ minor: 1990, currency: 'USD' }, 'en-US')).toBe('$19.90')
  })

  it('totals each currency separately and reports what it cannot convert', () => {
    const amounts = [
      { minor: 100, currency: 'USD' },
      { minor: 200, currency: 'EUR' },
      { minor: 50, currency: 'USD' },
      { minor: 1000, currency: 'JPY' },
    ]
    expect(totalsByCurrency(amounts)[0]).toEqual({ minor: 150, currency: 'USD' })
    const result = convertTotal(amounts, 'USD', { EUR: { rate: 1.1, date: '2026-12-01' } })
    expect(result.total).toEqual({ minor: 370, currency: 'USD' })
    expect(result.unconverted).toEqual([{ minor: 1000, currency: 'JPY' }])
    expect(result.complete).toBe(false)
    expect(convertTotal([{ minor: 1000, currency: 'JPY' }], 'USD', { JPY: { rate: 0.007, date: '' } }).total.minor).toBe(700)
  })

  it('picks a default currency from the locale', () => {
    expect(currencyForLocale('en-GB')).toBe('GBP')
    expect(currencyForLocale('de-DE')).toBe('EUR')
    expect(currencyForLocale('en')).toBe('USD')
  })
})

describe('settings and robots', () => {
  it('mixes units by default', () => {
    expect(defaultSettings('en-US')).toMatchObject({ robotMassUnit: 'lb', partMassUnit: 'g', lengthUnit: 'in' })
    expect(defaultSettings('en-GB')).toMatchObject({ robotMassUnit: 'kg', partMassUnit: 'g', lengthUnit: 'mm' })
  })

  it('needs only a name', () => {
    expect(robotInputSchema.safeParse({ ...EMPTY_ROBOT, name: 'Bob' }).success).toBe(true)
    expect(robotInputSchema.safeParse({ ...EMPTY_ROBOT, name: '   ' }).success).toBe(false)
    expect(robotInputSchema.safeParse({ ...EMPTY_ROBOT, name: 'a', cadUrl: 'javascript:alert(1)' }).success).toBe(false)
    expect(robotInputSchema.safeParse({ ...EMPTY_ROBOT, name: 'a', weightLimitKg: 0 }).success).toBe(false)
  })

  it('names copies without piling up suffixes', () => {
    expect(copyName('Bob', ['Bob'])).toBe('Bob (copy)')
    expect(copyName('Bob (copy)', ['Bob', 'Bob (copy)'])).toBe('Bob (copy 2)')
  })
})

describe('webpSize', () => {
  it('reads the size of each kind of still WebP', () => {
    expect(webpSize(webp(1600, 1200))).toEqual({ width: 1600, height: 1200 }) // lossless
    const lossy = new Uint8Array(webp())
    lossy.set([...'VP8 '].map((c) => c.charCodeAt(0)), 12)
    lossy.set([0x9d, 0x01, 0x2a, 0x40, 0x06, 0xb0, 0x04], 23)
    expect(webpSize(lossy.buffer)).toEqual({ width: 1600, height: 1200 })
    const extended = new Uint8Array(webp())
    extended.set([...'VP8X'].map((c) => c.charCodeAt(0)), 12)
    extended.set([0, 0, 0, 0, 0x3f, 0x06, 0, 0xaf, 0x04, 0], 20)
    expect(webpSize(extended.buffer)).toEqual({ width: 1600, height: 1200 })
  })

  it('refuses animations, other formats and files whose length is wrong', () => {
    const animated = new Uint8Array(webp())
    animated.set([...'VP8X'].map((c) => c.charCodeAt(0)), 12)
    animated[20] = 0x02
    expect(webpSize(animated.buffer)).toBeNull()
    expect(webpSize(new ArrayBuffer(64))).toBeNull()
    expect(webpSize(webp().slice(0, 40))).toBeNull()
    expect(webpSize(new ArrayBuffer(8))).toBeNull()
  })
})

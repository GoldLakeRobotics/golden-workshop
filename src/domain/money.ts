/** An amount as a whole number of minor units (cents, pence) plus an ISO 4217 code. */
export interface Money {
  minor: number
  currency: string
}

export const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'JPY', 'CNY', 'INR', 'BRL', 'MXN', 'ZAR']

export function isCurrencyCode(code: string): boolean {
  return /^[A-Z]{3}$/.test(code)
}

export function minorDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
}

/** Reads typed text without floating point. Empty is null; invalid (or too precise) is undefined. */
export function parseMoney(text: string, currency: string): Money | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const match = /^(\d*)(?:\.(\d*))?$/.exec(trimmed)
  if (!match || trimmed === '.') return undefined
  const digits = minorDigits(currency)
  const [, whole = '', fraction = ''] = match
  if (fraction.length > digits) return undefined
  const minor = Number(`${whole || '0'}${fraction.padEnd(digits, '0')}`)
  return Number.isSafeInteger(minor) ? { minor, currency } : undefined
}

/** The plain decimal text for an input field. */
export function moneyToText({ minor, currency }: Money): string {
  const digits = minorDigits(currency)
  if (digits === 0) return String(minor)
  const sign = minor < 0 ? '-' : ''
  const padded = String(Math.abs(minor)).padStart(digits + 1, '0')
  return `${sign}${padded.slice(0, -digits)}.${padded.slice(-digits)}`
}

export function formatMoney(money: Money, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency }).format(
    money.minor / 10 ** minorDigits(money.currency),
  )
}

/** Totals per currency; nothing is converted or dropped. */
export function totalsByCurrency(amounts: Money[]): Money[] {
  const totals = new Map<string, number>()
  for (const { minor, currency } of amounts) totals.set(currency, (totals.get(currency) ?? 0) + minor)
  return [...totals].map(([currency, minor]) => ({ currency, minor }))
}

/** A manual rate: one unit of the foreign currency is worth `rate` units of the base currency. */
export interface Rate {
  rate: number
  date: string
}

/** Converts what has a manual rate; the rest is returned so the total can be shown as incomplete. */
export function convertTotal(amounts: Money[], base: string, rates: Record<string, Rate>) {
  let minor = 0
  const unconverted: Money[] = []
  for (const amount of totalsByCurrency(amounts)) {
    const rate = amount.currency === base ? 1 : rates[amount.currency]?.rate
    if (rate === undefined || !(rate > 0)) unconverted.push(amount)
    else minor += (amount.minor / 10 ** minorDigits(amount.currency)) * rate * 10 ** minorDigits(base)
  }
  return { total: { minor: Math.round(minor), currency: base }, unconverted, complete: unconverted.length === 0 }
}

const REGION_CURRENCY: Record<string, string> = {
  US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN',
  JP: 'JPY', CN: 'CNY', IN: 'INR', BR: 'BRL', MX: 'MXN', ZA: 'ZAR',
  AT: 'EUR', BE: 'EUR', DE: 'EUR', ES: 'EUR', FI: 'EUR', FR: 'EUR', GR: 'EUR', IE: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR',
}

export function currencyForLocale(locale: string): string {
  const region = locale.split('-').find((part, i) => i > 0 && /^[A-Z]{2}$/.test(part))
  return (region && REGION_CURRENCY[region]) || 'USD'
}

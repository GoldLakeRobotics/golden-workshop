import { formatUnitMoney, type Amounts } from '../../domain/bom'
import { isCurrencyCode, moneyToText, type Money } from '../../domain/money'
import { formatNumber, fromBase, type MassUnit } from '../../domain/units'

/** A mass for a table cell: the number only, in the column's unit. */
export const massText = (kg: number | null | undefined, unit: MassUnit, decimals = 3) => (kg == null ? '' : formatNumber(fromBase(kg, unit), decimals))

/** Reads "12.50", "$12.50" or "12.50 EUR". Empty is null; anything else invalid is undefined. */
export function parseMoneyText(text: string, fallback: string): Money | null | undefined {
  const match = /^\s*[$€£¥]?\s*(\d*(?:\.\d*)?)\s*([A-Za-z]{3})?\s*$/.exec(text)
  if (!match) return undefined
  const [, digits = '', code] = match
  if (digits === '' || digits === '.') return code || text.trim() ? undefined : null
  const currency = (code ?? fallback).toUpperCase()
  if (!isCurrencyCode(currency)) return undefined
  const [whole = '0', fraction = ''] = digits.split('.')
  const places = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  if (fraction.length > places) return undefined
  const minor = Number(`${whole || '0'}${fraction.padEnd(places, '0')}`)
  return Number.isSafeInteger(minor) ? { minor, currency } : undefined
}

/** Input text for an amount; the currency is added only when it is not the workspace's. */
export const moneyCellText = (money: Money | null, fallback: string) => (money ? moneyToText(money) + (money.currency === fallback ? '' : ` ${money.currency}`) : '')

/** "$432.40 + €8.00", or the workspace currency's zero when there is nothing. */
export function amountsText(amounts: Amounts, fallback: string, locale?: string): string {
  // The workspace currency first, then the others by code.
  const parts = Object.entries(amounts).filter(([, minor]) => Math.abs(minor) > 1e-9).sort(([a], [b]) => Number(b === fallback) - Number(a === fallback) || a.localeCompare(b)).map(([currency, minor]) => formatUnitMoney(Math.round(minor), currency, locale))
  return parts.length ? parts.join(' + ') : formatUnitMoney(0, fallback, locale)
}

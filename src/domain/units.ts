// Values are stored in SI base units (kg, m). Units here are for entry and display only.
// Further quantity types are added with the features that use them.
const FACTORS = {
  mass: { g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237 },
  length: { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 },
} as const

export type Dimension = keyof typeof FACTORS
export type MassUnit = keyof (typeof FACTORS)['mass']
export type LengthUnit = keyof (typeof FACTORS)['length']
export type Unit = MassUnit | LengthUnit

export const MASS_UNITS = Object.keys(FACTORS.mass) as MassUnit[]
export const LENGTH_UNITS = Object.keys(FACTORS.length) as LengthUnit[]

function factor(unit: Unit): number {
  return { ...FACTORS.mass, ...FACTORS.length }[unit]
}

export const toBase = (value: number, unit: Unit) => value * factor(unit)
export const fromBase = (base: number, unit: Unit) => base / factor(unit)

/** Display text without float noise or trailing zeros. */
export function formatNumber(value: number, maxDecimals = 3): string {
  return String(Number(value.toFixed(maxDecimals)))
}

export function formatQuantity(base: number | null, unit: Unit): string {
  return base === null ? 'Not set' : `${formatNumber(fromBase(base, unit))} ${unit}`
}

/** Parses a non-negative decimal. Empty is null (unknown); anything else invalid is undefined. */
export function parseAmount(text: string): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return undefined
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

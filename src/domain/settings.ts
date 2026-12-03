import { currencyForLocale } from './money'
import type { LengthUnit, MassUnit } from './units'

export interface WeightClass {
  id: string
  name: string
  limitKg: number
}

export interface Settings {
  robotMassUnit: MassUnit
  partMassUnit: MassUnit
  lengthUnit: LengthUnit
  currency: string
  weightClasses: WeightClass[]
}

/** Starting values only; every one can be changed independently. */
export function defaultSettings(locale: string): Settings {
  const us = locale.endsWith('-US')
  return {
    robotMassUnit: us ? 'lb' : 'kg',
    partMassUnit: 'g',
    lengthUnit: us ? 'in' : 'mm',
    currency: currencyForLocale(locale),
    weightClasses: [],
  }
}

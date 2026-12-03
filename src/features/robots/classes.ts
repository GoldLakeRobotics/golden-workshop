import type { WeightClass } from '../../domain/settings'
import presets from '../../library/weightClasses.json'

export const allClasses = (own: WeightClass[]): WeightClass[] => [...presets, ...own]

export const className = (id: string | null, own: WeightClass[]) =>
  allClasses(own).find((c) => c.id === id)?.name ?? 'Custom'

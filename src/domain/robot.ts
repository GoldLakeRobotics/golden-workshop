import { z } from 'zod'
import { isCurrencyCode } from './money'

export const STATUSES = ['concept', 'design', 'building', 'ready', 'retired'] as const
export type RobotStatus = (typeof STATUSES)[number]
export const STATUS_LABELS: Record<RobotStatus, string> = {
  concept: 'Concept', design: 'Design', building: 'Building', ready: 'Ready', retired: 'Retired',
}

export const isHttpUrl = (value: string) => /^https?:\/\/\S+$/i.test(value)

/** The fields a person edits. Everything but the name is optional. */
export const robotInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  description: z.string().max(2000),
  weightClassId: z.string().nullable(),
  weightLimitKg: z.number().positive('The limit must be above zero').nullable(),
  budget: z.object({ minor: z.int().nonnegative(), currency: z.string().refine(isCurrencyCode) }).nullable(),
  status: z.enum(STATUSES),
  cadUrl: z.string().refine((v) => v === '' || isHttpUrl(v), 'Use a link starting http:// or https://'),
})
export type RobotInput = z.infer<typeof robotInputSchema>

export const robotSchema = robotInputSchema.extend({
  id: z.string().min(1),
  notes: z.string().max(100_000),
  coverImageId: z.string().min(1).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
})
export type Robot = z.infer<typeof robotSchema>

export const EMPTY_ROBOT: RobotInput = {
  name: '', description: '', weightClassId: null, weightLimitKg: null, budget: null, status: 'concept', cadUrl: '',
}

export function copyName(name: string, existing: string[]): string {
  const base = name.replace(/ \(copy(?: \d+)?\)$/, '').slice(0, 85)
  let candidate = `${base} (copy)`
  for (let n = 2; existing.includes(candidate); n++) candidate = `${base} (copy ${n})`
  return candidate
}

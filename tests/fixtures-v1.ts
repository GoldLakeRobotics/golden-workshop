// Records exactly as schema version 1 (app 0.2.0) writes them (no coverImageId). Never edit: add a new fixture per version.
export const V1_ROBOT = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Fixture Bot',
  description: 'Drum spinner',
  weightClassId: 'beetle',
  weightLimitKg: 1.36077711,
  budget: { minor: 25000, currency: 'GBP' },
  status: 'building' as const,
  cadUrl: 'https://example.com/cad',
  notes: 'Line one\nLine two',
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T11:00:00.000Z',
  archivedAt: null,
  deletedAt: null,
}

export const V1_SETTINGS = { id: 'app' as const, robotMassUnit: 'lb' as const, currency: 'GBP' }

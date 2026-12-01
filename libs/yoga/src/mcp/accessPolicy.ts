import { z } from 'zod'

export const dynamicPolicy = {
  policy: 'eligible-journeys',
  policyVersion: 1
} as const

export const accessPolicy = z.object({
  policy: z
    .enum(['fixed-journeys', 'eligible-journeys'])
    .default('fixed-journeys'),
  policyVersion: z.number().int().positive().default(1)
})

export function isDynamicPolicy(value: {
  policy?: string
  policyVersion?: number
}): boolean {
  return value.policy === dynamicPolicy.policy && value.policyVersion === 1
}

export function assertDynamicRead(
  value: {
    policy?: string
    policyVersion?: number
  },
  tool: string
): void {
  if (
    !isDynamicPolicy(value) ||
    !['journeys_list', 'journey_read', 'journey_preview'].includes(tool)
  )
    throw new Error('Access denied')
}

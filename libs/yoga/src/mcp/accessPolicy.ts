import { z } from 'zod'

import { mediaCommandNames } from './mediaContract'
import type { ReadRequest } from './readContract'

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

export function isDraftEditTool(tool: string): boolean {
  return [
    'journey_edit',
    'journey_operation_get',
    'journey_history',
    'journey_undo',
    'journey_redo'
  ].includes(tool)
}

/** History and receipts carry private edit results and require edit authority. */
export function assertDynamicRequest(
  value: { policy?: string; policyVersion?: number; mode: string },
  request: ReadRequest
): void {
  if (!isDraftEditTool(request.tool)) {
    assertDynamicRead(value, request.tool)
    return
  }
  if (
    !isDynamicPolicy(value) ||
    value.mode !== 'edit' ||
    (request.tool === 'journey_edit' &&
      request.input.commands.some(
        (command) =>
          command.type === 'card_starter_apply' ||
          (mediaCommandNames as readonly string[]).includes(command.type)
      ))
  )
    throw new Error('Access denied')
}

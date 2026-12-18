import {
  type AuthoringPlan,
  verifyAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import {
  type ReadRequest,
  boundedJson,
  fingerprint,
  internalSignature
} from '@core/yoga/mcp/readContract'

import type { JourneyReadsConfig } from './mcpReads'

/** The owner reports requirements; only MCP evaluates rollout targeting. */
export async function requestAuthoringDecision(
  config: JourneyReadsConfig,
  credential: string,
  plan: AuthoringPlan
) {
  if (!config.authoringUrl) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  const body = JSON.stringify(plan)
  const value = await boundedJson(
    await fetch(config.authoringUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-mcp-context': credential,
        'x-mcp-signature': internalSignature(
          credential,
          body,
          config.internalSecret
        )
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    })
  )
  return verifyAuthoringDecision(value, credential, plan, config.internalSecret)
}

export async function mediaLibraryAllowed(
  config: JourneyReadsConfig,
  credential: string,
  request: Extract<
    ReadRequest,
    {
      tool:
        | 'journey_media_search'
        | 'journey_edit'
        | 'journey_undo'
        | 'journey_redo'
    }
  >,
  expectedRevision: string
): Promise<boolean> {
  return requestAuthoringDecision(config, credential, {
    contractVersion: '1',
    environment: config.environment as AuthoringPlan['environment'],
    journeyId: request.input.journeyId,
    expectedRevision,
    planHash: fingerprint(request),
    features: ['mediaLibrary'],
    phase: 'planning'
  }).then(
    () => true,
    () => false
  )
}

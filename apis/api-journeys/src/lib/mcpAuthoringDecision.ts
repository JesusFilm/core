import {
  type AuthoringFeature,
  type AuthoringPlan,
  verifyAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import {
  type ReadRequest,
  boundedJson,
  fingerprint,
  internalSignature
} from '@core/yoga/mcp/readContract'

import type { ContentPlan } from './mcpContent'
import type { JourneyReadsConfig } from './mcpReads'
import type { StructurePlan } from './mcpStructureState'

/** Classify concrete writes, including the fields of newly copied descendants. */
export function plannedAuthoringRequirements(
  structure: StructurePlan | undefined,
  content: ContentPlan[] = []
): AuthoringFeature[] {
  const features = new Set<AuthoringFeature>(structure?.requiredFeatures ?? [])
  // Structure requirements compare original and final liveness/settings. A raw
  // create/patch alone cannot distinguish removal from restoration, or disabled
  // copies from enabled ones. Content presentation plans retain their own gate.
  if (
    structure?.requiresChat ||
    content.some((plan) => plan.gate === 'aiChatEditor')
  )
    features.add('aiChatEditor')
  for (const write of [...(structure?.blockWrites ?? []), ...content]) {
    const fields: Record<string, unknown> | undefined =
      write.create ?? write.patch
    if (!fields) continue
    const changes = (name: string) =>
      Object.prototype.hasOwnProperty.call(fields, name) &&
      (write.create
        ? fields[name] !== null && fields[name] !== undefined
        : fields[name] !== undefined)
    if (changes('eventLabel') || changes('endEventLabel'))
      features.add('editJourneyTrackingMetrics')
    if (changes('slug')) features.add('websiteMode')
  }
  return [...features].sort()
}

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

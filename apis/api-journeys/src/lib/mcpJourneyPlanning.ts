import { Prisma } from '@core/prisma/journeys/client'
import type { AuthoringFeature } from '@core/yoga/mcp/authoringContract'
import {
  type EditInput,
  type OperationReceipt,
  type TypographyCommand,
  canonicalFingerprint,
  isStructureCommand
} from '@core/yoga/mcp/editContract'
import { isFormCommand } from '@core/yoga/mcp/formContract'
import {
  type PresentationCommand,
  createdInverse
} from '@core/yoga/mcp/presentationContract'
import { assertStructuredResultSize } from '@core/yoga/mcp/readContract'

import type { FeatureCheck } from './mcpAppearance'
import {
  type ContentInverse,
  type ContentPlan,
  createdState,
  planContent
} from './mcpContent'
import type { DestinationAccess } from './mcpFormDestinations'
import { hasStructureHistory, planHistory } from './mcpHistory'
import {
  type MediaProjection,
  classifyMediaPlan,
  validateMediaPlan
} from './mcpMedia'
import { executeStructure, planStructure } from './mcpStructure'
import { planStructureHistory } from './mcpStructureHistory'
import type { StructureInverse, StructurePlan } from './mcpStructureState'

type Journey = Parameters<typeof planStructure>[1]
type HistoryEntry = Pick<
  Prisma.McpEditHistoryGetPayload<Record<string, never>>,
  | 'id'
  | 'operationId'
  | 'changes'
  | 'undone'
  | 'historyGeneration'
  | 'expiresAt'
>
type Edit =
  | { commands: EditInput['commands'] }
  | { entry: HistoryEntry; direction: 'undo' | 'redo' }
interface PlanningContext {
  media?: MediaProjection
  canEditChat?: () => Promise<boolean>
  destinationAccess?: DestinationAccess
  actorId?: string
  checkFeature?: FeatureCheck
}
type ReceiptFields = Pick<
  OperationReceipt,
  | 'changedFields'
  | 'idMap'
  | 'duplicateIdMap'
  | 'duplicateMaps'
  | 'affectedLinks'
  | 'warnings'
>

export interface SavedJourneyEdit {
  contentChanged: boolean
  actionCount: number
  changes: Array<ContentInverse | StructureInverse>
  hasContentEffect: boolean
  receiptFields: ReceiptFields
}

export interface JourneyEditPlan {
  hash: string
  requiredFeatures: AuthoringFeature[]
  languageId?: string
  requiresChat: boolean
  execute: (afterChild?: () => Promise<void>) => Promise<SavedJourneyEdit>
}

/** A planning failure the save owner can retain before coordinator acceptance. */
export class JourneyPlanRejection extends Error {
  constructor(
    readonly code:
      | 'HISTORY_CONFLICT'
      | 'HISTORY_UNAVAILABLE'
      | 'LIMIT_EXCEEDED'
      | 'AMBIGUOUS_INSERTION'
  ) {
    super(code)
  }
}

function plannedRequirements(
  structure: StructurePlan | undefined,
  content: ContentPlan[] = []
): AuthoringFeature[] {
  const features = new Set<AuthoringFeature>(structure?.requiredFeatures ?? [])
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

async function restoration(
  tx: Prisma.TransactionClient,
  journey: Journey,
  changes: Prisma.JsonValue,
  direction: 'undo' | 'redo',
  context: PlanningContext
): Promise<{ structuralPlan?: StructurePlan; plans: ContentPlan[] }> {
  if (!hasStructureHistory(changes))
    return {
      plans: await planHistory(
        tx,
        journey.id,
        changes,
        direction,
        context.canEditChat ?? (async () => false)
      )
    }
  return {
    structuralPlan: await planStructureHistory(
      tx,
      journey,
      changes,
      direction,
      context.canEditChat,
      context.destinationAccess,
      context.checkFeature
    ),
    plans: []
  }
}

/** Inspect retained history without accepting a write or requiring media effects. */
export async function journeyHistoryRequirements(
  tx: Prisma.TransactionClient,
  journey: Journey,
  changes: Prisma.JsonValue,
  direction: 'undo' | 'redo',
  context: PlanningContext
): Promise<AuthoringFeature[]> {
  const { structuralPlan, plans } = await restoration(
    tx,
    journey,
    changes,
    direction,
    context
  )
  if (structuralPlan) await classifyMediaPlan(tx, structuralPlan)
  return plannedRequirements(structuralPlan, plans)
}

/** Validate a complete batch under the caller's locks. Execute only in its
 * accepted content transaction; re-plan after coordinator acceptance.
 */
export async function planJourneyEdit(
  tx: Prisma.TransactionClient,
  journey: Journey,
  edit: Edit,
  context: PlanningContext = {}
): Promise<JourneyEditPlan> {
  let structuralPlan: StructurePlan | undefined
  let plans: ContentPlan[] = []
  let idMap: Record<string, string> = {}
  if ('entry' in edit) {
    try {
      ;({ structuralPlan, plans } = await restoration(
        tx,
        journey,
        edit.entry.changes,
        edit.direction,
        context
      ))
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === 'HISTORY_CONFLICT' ||
          error.message === 'HISTORY_UNAVAILABLE')
      )
        throw new JourneyPlanRejection(error.message)
      throw error
    }
  } else if (
    edit.commands.every(
      (command): command is PresentationCommand | TypographyCommand =>
        !isStructureCommand(command) && !isFormCommand(command)
    )
  ) {
    ;({ plans, idMap } = await planContent(
      tx,
      journey.id,
      edit.commands,
      context.canEditChat ?? (async () => false)
    ))
  } else {
    try {
      structuralPlan = await planStructure(
        tx,
        journey,
        edit.commands,
        context.media,
        context.canEditChat,
        context.destinationAccess,
        {
          actorId: context.actorId ?? '',
          check: context.checkFeature ?? (async () => false)
        }
      )
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === 'LIMIT_EXCEEDED' ||
          error.message === 'AMBIGUOUS_INSERTION')
      )
        throw new JourneyPlanRejection(error.message)
      throw error
    }
  }
  if (structuralPlan) {
    await validateMediaPlan(
      tx,
      structuralPlan,
      context.media,
      journey.website === true
    )
    try {
      assertStructuredResultSize({
        changedFields: structuralPlan.changedFields,
        idMap: structuralPlan.idMap,
        duplicateIdMap: structuralPlan.duplicateIdMap,
        duplicateMaps: structuralPlan.duplicateMaps,
        affectedLinks: structuralPlan.affectedLinks,
        warnings: structuralPlan.warnings,
        receiptEnvelope: ' '.repeat(4096)
      })
    } catch (error) {
      if (error instanceof Error && error.message === 'LIMIT_EXCEEDED')
        throw new JourneyPlanRejection('LIMIT_EXCEEDED')
      throw error
    }
  }
  const requestedLanguage =
    'commands' in edit
      ? edit.commands.find(
          (command) =>
            command.type === 'journey_details_set' &&
            command.languageId !== undefined
        )
      : undefined
  const languageId =
    structuralPlan?.journeyPatch.languageId ??
    (requestedLanguage?.type === 'journey_details_set'
      ? requestedLanguage.languageId
      : undefined)
  if (languageId !== undefined && typeof languageId !== 'string')
    throw new Error('VALIDATION_FAILED')
  return {
    hash: canonicalFingerprint({
      structuralPlan,
      plans,
      history:
        'entry' in edit
          ? {
              entryId: edit.entry.id,
              operationId: edit.entry.operationId,
              changes: edit.entry.changes,
              undone: edit.entry.undone,
              historyGeneration: edit.entry.historyGeneration,
              expiresAt: edit.entry.expiresAt.toISOString()
            }
          : undefined
    }),
    requiredFeatures: plannedRequirements(structuralPlan, plans),
    languageId,
    requiresChat:
      structuralPlan?.requiresChat === true ||
      plans.some((plan) => plan.gate === 'aiChatEditor'),
    execute: async (afterChild) => {
      const changes: SavedJourneyEdit['changes'] = []
      if (structuralPlan) {
        await executeStructure(tx, structuralPlan, afterChild)
        changes.push(...structuralPlan.changes)
      }
      const changedFields = new Map<
        string,
        Set<OperationReceipt['changedFields'][number]['fields'][number]>
      >()
      for (const plan of plans) {
        if (plan.create) {
          await tx.block.create({ data: plan.create })
          if (plan.create.typename === 'IconBlock') await afterChild?.()
        } else if (plan.patch) {
          await tx.block.update({
            where: { id: plan.blockId },
            data: plan.patch
          })
        }
        if (plan.inverse) changes.push(plan.inverse)
        if (plan.captureCreated) {
          const blocks = []
          for (const id of plan.captureCreated.ids) {
            const block = await tx.block.findUniqueOrThrow({
              where: { id, journeyId: journey.id }
            })
            blocks.push({ id, state: createdState(block) })
          }
          changes.push(
            createdInverse.parse({
              type: 'content_created',
              parent: plan.captureCreated.parent,
              blocks
            })
          )
        }
        const fields = changedFields.get(plan.blockId) ?? new Set()
        plan.fields.forEach((field) => fields.add(field))
        changedFields.set(plan.blockId, fields)
      }
      return {
        contentChanged:
          plans.some((plan) => plan.create || plan.patch) ||
          (structuralPlan?.objectCount ?? 0) > 0,
        actionCount:
          'entry' in edit
            ? 1
            : (structuralPlan?.actionCount ??
              plans.reduce(
                (count, plan) => count + (plan.actionCount ?? 0),
                0
              )),
        changes,
        hasContentEffect: Boolean(plans.length || structuralPlan?.objectCount),
        receiptFields: {
          changedFields:
            structuralPlan?.changedFields ??
            [...changedFields].map(([blockId, fields]) => ({
              blockId,
              fields: [...fields]
            })),
          idMap: structuralPlan?.idMap ?? idMap,
          ...(structuralPlan
            ? {
                duplicateIdMap: structuralPlan.duplicateIdMap,
                duplicateMaps: structuralPlan.duplicateMaps,
                affectedLinks: structuralPlan.affectedLinks
              }
            : {}),
          warnings:
            structuralPlan?.warnings ??
            ('entry' in edit
              ? [
                  'Restored recorded content and presentation. This batch has no upload, generation or provider effects.'
                ]
              : [])
        }
      }
    }
  }
}

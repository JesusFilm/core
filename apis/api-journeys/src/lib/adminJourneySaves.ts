import isEqual from 'lodash/isEqual'
import omit from 'lodash/omit'
import pick from 'lodash/pick'

import { Action, Prisma } from '@core/prisma/journeys/client'

import { countJourneySave } from './journeySaveCounts'

type ContentEntity =
  | 'block'
  | 'action'
  | 'journey'
  | 'journeyTheme'
  | 'chatButton'

const JOURNEY_CONTENT_FIELDS = [
  'title',
  'languageId',
  'themeMode',
  'themeName',
  'description',
  'creatorDescription',
  'creatorImageBlockId',
  'primaryImageBlockId',
  'seoTitle',
  'seoDescription',
  'hostId',
  'website',
  'showShareButton',
  'showLikeButton',
  'showDislikeButton',
  'displayTitle',
  'showHosts',
  'showChatButtons',
  'showReactionButtons',
  'showLogo',
  'showMenu',
  'showDisplayTitle',
  'showAssistant',
  'menuButtonIcon',
  'menuStepBlockId',
  'logoImageBlockId',
  'socialNodeX',
  'socialNodeY'
] as const

async function readContent(
  tx: Prisma.TransactionClient,
  entity: ContentEntity,
  id: string
): Promise<unknown> {
  switch (entity) {
    case 'block':
      return await tx.block.findUnique({
        where: { id },
        include: { action: true }
      })
    case 'action':
      return await tx.action.findUnique({ where: { parentBlockId: id } })
    case 'journey':
      return pick(
        await tx.journey.findUnique({ where: { id } }),
        JOURNEY_CONTENT_FIELDS
      )
    case 'journeyTheme':
      return await tx.journeyTheme.findUnique({ where: { id } })
    case 'chatButton':
      return await tx.chatButton.findUnique({ where: { id } })
  }
}

function actionContent(value: unknown): unknown {
  if (value == null || typeof value !== 'object') return value
  const action = value as Partial<Action>
  const common = [
    'parentBlockId',
    'gtmEventName',
    'customizable',
    'parentStepId'
  ]
  if (action.blockId != null) return pick(action, [...common, 'blockId'])
  if (action.email != null) return pick(action, [...common, 'email'])
  if (action.phone != null)
    return {
      ...pick(action, [...common, 'phone', 'countryCode']),
      contactAction: action.contactAction ?? 'call'
    }
  if (action.chatUrl != null)
    return pick(action, [...common, 'chatUrl', 'target'])
  return pick(action, [...common, 'url', 'target'])
}

function contentValue(value: unknown, entity: ContentEntity): unknown {
  if (entity === 'action') return actionContent(value)
  if (value == null || typeof value !== 'object') return value
  const row = omit(value, ['createdAt', 'updatedAt', 'exportOrder', 'userId'])
  if ('action' in row) row.action = actionContent(row.action)
  return row
}

/** Capture only at an authorized ordinary save site, never around derived work. */
export async function saveAdminContent<T>(
  tx: Prisma.TransactionClient,
  owner: { journeyId?: string; entity: ContentEntity; id: string },
  write: () => Promise<T>
): Promise<T> {
  const table = {
    block: 'Block',
    action: 'Action',
    journey: 'Journey',
    journeyTheme: 'JourneyTheme',
    chatButton: 'ChatButton'
  }[owner.entity]
  const key = owner.entity === 'action' ? 'parentBlockId' : 'id'
  // Lock the row at the point its write would acquire it, before comparing.
  // Identifiers come exclusively from the server-owned entity mapping.
  await tx.$queryRaw(
    Prisma.sql`SELECT ${Prisma.raw(`"${key}"`)} FROM ${Prisma.raw(`"${table}"`)} WHERE ${Prisma.raw(`"${key}"`)} = ${owner.id} FOR NO KEY UPDATE`
  )
  const before = await readContent(tx, owner.entity, owner.id)
  const result = await write()
  const after = await readContent(tx, owner.entity, owner.id)
  const contentChanged = !isEqual(
    contentValue(before, owner.entity),
    contentValue(after, owner.entity)
  )
  if (!contentChanged) return result
  const directOwners =
    owner.entity === 'chatButton' ? [before, after] : [after ?? before]
  const journeyIds = new Set(
    owner.journeyId != null
      ? [owner.journeyId]
      : directOwners
          .map((row) => (row as { journeyId?: string } | null)?.journeyId)
          .filter((journeyId): journeyId is string => journeyId != null)
  )
  if (journeyIds.size === 0)
    throw new Error('Admin content save has no owning journey')
  for (const journeyId of journeyIds) {
    await countJourneySave(tx, {
      journeyId,
      source: 'admin',
      contentChanged
    })
  }
  return result
}

/** The unique insert serializes concurrent first saves before the comparison. */
export async function upsertAdminAction(
  tx: Prisma.TransactionClient,
  journeyId: string,
  args: {
    where: { parentBlockId: string }
    create: Prisma.ActionCreateInput
    update: Prisma.ActionUpdateInput
  }
): Promise<Action> {
  const { create, where } = args
  const inserted = await tx.action.createMany({
    data: {
      ...omit(create, ['parentBlock', 'block', 'journey']),
      parentBlockId: where.parentBlockId,
      blockId: create.block?.connect?.id,
      journeyId: create.journey?.connect?.id
    },
    skipDuplicates: true
  })
  if (inserted.count > 0) {
    const result = await tx.action.findUniqueOrThrow({ where })
    await countJourneySave(tx, {
      journeyId,
      source: 'admin',
      contentChanged: true
    })
    return result
  }
  return await saveAdminContent(
    tx,
    { journeyId, entity: 'action', id: where.parentBlockId },
    async () => await tx.action.upsert(args)
  )
}

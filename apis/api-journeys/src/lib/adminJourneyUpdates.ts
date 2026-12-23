import { GraphQLError } from 'graphql'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { Action, journeyAcl } from '../schema/journey/journey.acl'

import { type ActivityAuthority, readJourneyActivity } from './mcpActivity'

export interface AdminJourneyUpdate {
  revision: string
  currentRevision: string
  focusStepId: string | null
  agentActive: boolean
}

async function assertAdminJourneyAccess(
  db: PrismaClient,
  journeyId: string,
  userId: string
): Promise<void> {
  const [journey, role] = await Promise.all([
    db.journey.findUnique({
      where: { id: journeyId, deletedAt: null },
      select: {
        template: true,
        userJourneys: {
          where: { userId },
          select: { userId: true, role: true }
        },
        team: {
          select: {
            userTeams: {
              where: { userId },
              select: { userId: true, role: true }
            }
          }
        }
      }
    }),
    db.userRole.findUnique({ where: { userId }, select: { roles: true } })
  ])
  if (
    !journey ||
    !journeyAcl(Action.Update, journey, {
      id: userId,
      roles: role?.roles ?? []
    } as Parameters<typeof journeyAcl>[2])
  )
    throw new GraphQLError('user is not allowed to view journey', {
      extensions: { code: 'FORBIDDEN' }
    })
}

export async function readAdminJourneyUpdate(
  db: PrismaClient,
  journeyId: string,
  userId: string,
  activityAuthority?: ActivityAuthority
): Promise<AdminJourneyUpdate> {
  await assertAdminJourneyAccess(db, journeyId, userId)
  const marker = await db.journeyRevision.findUnique({ where: { journeyId } })
  if (!marker) throw new Error('journey revision unavailable')
  const agentActive = await readJourneyActivity(
    db,
    journeyId,
    activityAuthority
  )
  // Presence can await another service. Recheck the subscriber after that wait.
  if (activityAuthority) await assertAdminJourneyAccess(db, journeyId, userId)
  return {
    revision: marker.lastMcpRevision?.toString() ?? '0',
    currentRevision: marker.revision.toString(),
    focusStepId: marker.lastMcpFocusStepId ?? null,
    agentActive
  }
}

/** Each iterator reads the owning database, including across replicas and reconnects. */
export function subscribeAdminJourneyUpdates(
  db: PrismaClient,
  journeyId: string,
  userId: string,
  activityAuthority?: ActivityAuthority
): AsyncIterableIterator<AdminJourneyUpdate> {
  let stopped = false
  let wake: (() => void) | undefined
  const waitForNextRead = (): Promise<void> =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1000)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  const iterator = (async function* () {
    let delivered: string | undefined
    while (!stopped) {
      const notice = await readAdminJourneyUpdate(
        db,
        journeyId,
        userId,
        activityAuthority
      )
      if (stopped) return
      const displayState = `${notice.currentRevision}:${notice.revision}:${notice.agentActive}`
      if (displayState !== delivered) {
        delivered = displayState
        yield notice
      }
      if (stopped) return
      await waitForNextRead()
    }
  })()
  return {
    next: (...args) => iterator.next(...args),
    return: async () => {
      stopped = true
      wake?.()
      return iterator.return(undefined)
    },
    throw: async (error) => {
      stopped = true
      wake?.()
      return iterator.throw(error)
    },
    [Symbol.asyncIterator]() {
      return this
    }
  }
}

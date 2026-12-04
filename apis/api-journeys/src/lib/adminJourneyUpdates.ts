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

export async function readAdminJourneyUpdate(
  db: PrismaClient,
  journeyId: string,
  userId: string,
  activityAuthority?: ActivityAuthority
): Promise<AdminJourneyUpdate> {
  const [journey, role] = await Promise.all([
    db.journey.findUnique({
      where: { id: journeyId, deletedAt: null },
      include: { userJourneys: true, team: { include: { userTeams: true } } }
    }),
    db.userRole.findUnique({ where: { userId } })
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
  const marker = await db.journeyRevision.findUnique({ where: { journeyId } })
  if (!marker) throw new Error('journey revision unavailable')
  return {
    revision: marker.lastMcpRevision?.toString() ?? '0',
    currentRevision: marker.revision.toString(),
    focusStepId: marker.lastMcpFocusStepId ?? null,
    agentActive: await readJourneyActivity(db, journeyId, activityAuthority)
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
      const displayState = `${notice.revision}:${notice.agentActive}`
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

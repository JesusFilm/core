import { encodeGlobalID } from '@pothos/plugin-relay'
import { parse } from 'graphql'
import { vi } from 'vitest'
import { mock } from 'vitest-mock-extended'

import type { Event } from '@core/prisma/journeys/client'
import { getUserFromPayload } from '@core/yoga/firebaseClient'
import { type InteropContext, getInteropContext } from '@core/yoga/interop'

import { getClient } from '../../../../test/client'
import { prismaMock } from '../../../../test/prismaMock'
import { INTERACTION_EVENT_FILTER } from '../capture/captureTypes'

vi.mock('@core/yoga/firebaseClient', () => ({ getUserFromPayload: vi.fn() }))
vi.mock('@core/yoga/interop', () => ({ getInteropContext: vi.fn() }))

const client = getClient()
const eventId = encodeGlobalID('JourneyEvent', 'event-a')
const secondEventId = encodeGlobalID('JourneyEvent', 'event-b')
const singleEventQuery = parse(`
  query ReadEvent($id: ID!) {
    node(id: $id) { id ... on JourneyEvent { typename } }
  }
`)
const batchEventQuery = parse(
  'query ReadEvents($ids: [ID!]!) { nodes(ids: $ids) { id } }'
)

function setReader(
  id: string,
  email: string | null = 'reader@example.com'
): void {
  vi.mocked(getUserFromPayload).mockReturnValue({
    id,
    firstName: 'Reader',
    email,
    emailVerified: true
  })
}

function expectScopedRead(id: string, readerUserId: string): void {
  expect(prismaMock.event.findUnique).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        id,
        AND: [
          {
            journey: {
              deletedAt: null,
              OR: [
                {
                  team: {
                    userTeams: {
                      some: {
                        userId: readerUserId,
                        role: { in: ['manager', 'member'] }
                      }
                    }
                  }
                },
                {
                  userJourneys: {
                    some: { userId: readerUserId, role: 'owner' }
                  }
                }
              ]
            }
          },
          INTERACTION_EVENT_FILTER
        ]
      }
    })
  )
}

describe('JourneyEvent access', () => {
  it.each(['public', 'interop', 'empty user ID'])(
    'requires a user for %s reads',
    async (type) => {
      // Pothos checks that the event delegate exists before calling findUnique.
      prismaMock.event.findUnique.mockResolvedValue(null)
      if (type === 'empty user ID') setReader('')
      else vi.mocked(getUserFromPayload).mockReturnValue(null)
      vi.mocked(getInteropContext).mockReturnValue(
        type === 'interop' ? mock<InteropContext>() : null
      )
      const errors = [{ extensions: { code: 'UNAUTHENTICATED' } }]
      expect(
        await client({ document: singleEventQuery, variables: { id: eventId } })
      ).toMatchObject({
        data: { node: null },
        errors
      })
      expect(
        await client({
          document: batchEventQuery,
          variables: { ids: [eventId, secondEventId] }
        })
      ).toMatchObject({
        data: null,
        errors
      })
      expect(prismaMock.event.findUnique).not.toHaveBeenCalled()
      expect(prismaMock.event.findUniqueOrThrow).not.toHaveBeenCalled()
      expect(prismaMock.event.findMany).not.toHaveBeenCalled()
    }
  )

  it.each(['reader@example.com', null])(
    'scopes individual reads by user ID with email %s',
    async (email) => {
      prismaMock.event.findUnique
        .mockResolvedValueOnce(
          mock<Event>({ id: 'event-a', typename: 'JourneyViewEvent' })
        )
        .mockResolvedValueOnce(null)

      const read = async (readerUserId: string) => {
        setReader(readerUserId, email)
        return await client({
          document: singleEventQuery,
          variables: { id: eventId }
        })
      }

      expect(await read('reader-a')).toEqual({
        data: { node: { id: eventId, typename: 'JourneyViewEvent' } }
      })
      expectScopedRead('event-a', 'reader-a')
      expect(await read('reader-b')).toEqual({ data: { node: null } })
      expectScopedRead('event-a', 'reader-b')
      expect(prismaMock.event.findUnique).toHaveBeenCalledTimes(2)
    }
  )

  it('scopes every event in a batch and keeps result positions', async () => {
    prismaMock.event.findUnique
      .mockResolvedValueOnce(mock<Event>({ id: 'event-a' }))
      .mockResolvedValueOnce(null)

    setReader('reader-a')
    const result = await client({
      document: batchEventQuery,
      variables: { ids: [eventId, secondEventId] }
    })

    expect(result).toEqual({ data: { nodes: [{ id: eventId }, null] } })
    expectScopedRead('event-a', 'reader-a')
    expectScopedRead('event-b', 'reader-a')
    expect(prismaMock.event.findUnique).toHaveBeenCalledTimes(2)
  })
})

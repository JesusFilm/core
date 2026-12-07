import { vi } from 'vitest'

import { getClient } from '../../../../test/client'
import { prismaMock } from '../../../../test/prismaMock'
import { graphql } from '../../../lib/graphql/subgraphGraphql'
import { appendEventToGoogleSheets } from '../eventService'

vi.mock('../eventService', async () => {
  const actual = await vi.importActual('../eventService')
  return {
    ...actual,
    appendEventToGoogleSheets: vi.fn().mockResolvedValue(undefined)
  }
})

describe('multiselectSubmissionEventCreate', () => {
  const mockUser = { id: 'userId' }
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const MULTISELECT_SUBMISSION_EVENT_CREATE = graphql(`
    mutation MultiselectSubmissionEventCreate(
      $input: MultiselectSubmissionEventCreateInput!
    ) {
      multiselectSubmissionEventCreate(input: $input) {
        id
        journeyId
        label
        value
      }
    }
  `)

  const input = {
    id: 'evt-1',
    blockId: 'blockId',
    stepId: 'stepId',
    label: 'Question label',
    values: ['Option A', 'Option B']
  }

  const createdEvent = {
    id: input.id,
    typename: 'MultiselectSubmissionEvent',
    journeyId: 'journeyId',
    label: input.label,
    value: 'Option A, Option B',
    createdAt: new Date('2026-01-01T00:00:00.000Z')
  } as any

  beforeEach(() => {
    vi.clearAllMocks()
    // validateBlockEvent dependencies
    prismaMock.block.findUnique.mockResolvedValue({
      id: 'blockId',
      journeyId: 'journeyId'
    } as any)
    prismaMock.journey.findUnique.mockResolvedValue({
      id: 'journeyId',
      teamId: 'teamId'
    } as any)
    // validateBlock(stepId, journeyId)
    prismaMock.block.findFirst.mockResolvedValue({
      id: 'stepId',
      journeyId: 'journeyId',
      deletedAt: null
    } as any)
    // getByUserIdAndJourneyId: visitor upsert, then journeyVisitor upsert
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ id: 'visitorId' }])
      .mockResolvedValueOnce([
        { journeyId: 'journeyId', visitorId: 'visitorId', activityCount: 0 }
      ])

    prismaMock.event.create.mockResolvedValue(createdEvent)
    prismaMock.event.findMany.mockResolvedValue([createdEvent])
    prismaMock.event.findUnique.mockResolvedValue(createdEvent)
    // Pothos Prisma re-fetches the returned event via findUniqueOrThrow
    prismaMock.event.findUniqueOrThrow.mockResolvedValue(createdEvent)
    prismaMock.journeyVisitor.update.mockResolvedValue({} as any)
  })

  it('creates a MultiselectSubmissionEvent', async () => {
    const result = await authClient({
      document: MULTISELECT_SUBMISSION_EVENT_CREATE,
      variables: { input }
    })

    expect(prismaMock.event.create).toHaveBeenCalledWith({
      data: {
        id: input.id,
        typename: 'MultiselectSubmissionEvent',
        journeyId: 'journeyId',
        blockId: input.blockId,
        stepId: input.stepId,
        label: input.label,
        value: 'Option A, Option B',
        visitorId: 'visitorId'
      }
    })

    expect(prismaMock.journeyVisitor.update).toHaveBeenCalledWith({
      where: {
        journeyId_visitorId: {
          journeyId: 'journeyId',
          visitorId: 'visitorId'
        }
      },
      data: {
        activityCount: 1,
        lastMultiselectSubmission: input.label
      }
    })

    expect(appendEventToGoogleSheets).toHaveBeenCalledWith({
      journeyId: 'journeyId',
      teamId: 'teamId',
      row: [
        'visitorId',
        '2026-01-01T00:00:00.000Z',
        '',
        '',
        '',
        'blockId-Question label',
        'Option A, Option B'
      ]
    })

    expect(result).toEqual({
      data: {
        multiselectSubmissionEventCreate: {
          id: input.id,
          journeyId: 'journeyId',
          label: input.label,
          value: 'Option A, Option B'
        }
      }
    })
  })

  it('returns an error when the block does not exist', async () => {
    prismaMock.block.findUnique.mockResolvedValue(null)

    const result = await authClient({
      document: MULTISELECT_SUBMISSION_EVENT_CREATE,
      variables: { input }
    })

    expect(result).toEqual(
      expect.objectContaining({
        errors: [expect.objectContaining({ message: 'Block does not exist' })]
      })
    )
    expect(prismaMock.event.create).not.toHaveBeenCalled()
  })
})

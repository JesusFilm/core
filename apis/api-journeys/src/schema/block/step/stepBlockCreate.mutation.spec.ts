import { type MockedFunction, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'

import { Block } from '@core/prisma/journeys/client'

import { getClient } from '../../../../test/client'
import { journeyWithAcl } from '../../../../test/journeyWithAcl'
import { prismaMock } from '../../../../test/prismaMock'
import { Action, ability } from '../../../lib/auth/ability'
import { fetchJourneyWithAclIncludes } from '../../../lib/auth/fetchJourneyWithAclIncludes'
import { graphql } from '../../../lib/graphql/subgraphGraphql'

vi.mock('../../../lib/auth/ability', () => ({
  Action: { Update: 'update' },
  ability: vi.fn(),
  subject: vi.fn((type, object) => ({ subject: type, object }))
}))

vi.mock('../../../lib/auth/fetchJourneyWithAclIncludes', () => ({
  fetchJourneyWithAclIncludes: vi.fn()
}))

describe('stepBlockCreate', () => {
  const mockUser = { id: 'userId' }
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const STEP_BLOCK_CREATE = graphql(`
    mutation StepBlockCreate($input: StepBlockCreateInput!) {
      stepBlockCreate(input: $input) {
        id
        journeyId
        parentBlockId
        parentOrder
        ... on StepBlock {
          locked
          nextBlockId
          x
          y
        }
      }
    }
  `)
  const mockAbility = ability as MockedFunction<typeof ability>

  const input = {
    journeyId: 'journeyId'
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchJourneyWithAclIncludes).mockResolvedValue(journeyWithAcl())
    mockAbility.mockReturnValue(true)
    prismaMock.block.findFirst.mockResolvedValue(
      mock<Block>({ id: 'nextStepId', journeyId: input.journeyId })
    )
    prismaMock.block.findMany.mockResolvedValue([])
  })

  it('rejects a next step reference outside the journey before writing', async () => {
    prismaMock.block.findFirst.mockResolvedValue(null)

    const result = await authClient({
      document: STEP_BLOCK_CREATE,
      variables: { input: { ...input, nextBlockId: 'nextStepId' } }
    })

    expect(result).toMatchObject({
      errors: [{ extensions: { code: 'BAD_USER_INPUT' } }]
    })
    expect(prismaMock.block.findFirst).toHaveBeenCalledWith({
      where: { id: 'nextStepId', journeyId: input.journeyId, deletedAt: null }
    })
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('creates step block when authorized', async () => {
    const tx = {
      block: {
        create: vi.fn().mockResolvedValue({
          id: 'blockId',
          typename: 'StepBlock',
          parentOrder: 0,
          journeyId: 'journeyId',
          parentBlockId: null,
          locked: false,
          nextBlockId: null,
          x: null,
          y: null,
          journey: { id: 'journeyId' }
        }),
        findMany: vi.fn().mockResolvedValue([])
      },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    }
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: STEP_BLOCK_CREATE,
      variables: { input }
    })

    expect(prismaMock.block.findFirst).not.toHaveBeenCalled()
    expect(tx.block.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          typename: 'StepBlock',
          journey: { connect: { id: 'journeyId' } },
          parentOrder: 0
        })
      })
    )
    expect(tx.journey.update).toHaveBeenCalled()

    expect(result).toEqual({
      data: {
        stepBlockCreate: expect.objectContaining({
          id: 'blockId',
          journeyId: 'journeyId',
          parentBlockId: null,
          locked: false
        })
      }
    })
  })

  it('returns FORBIDDEN when unauthorized', async () => {
    mockAbility.mockReturnValue(false)

    const result = await authClient({
      document: STEP_BLOCK_CREATE,
      variables: { input }
    })

    expect(prismaMock.block.findFirst).not.toHaveBeenCalled()
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'user is not allowed to create block'
        })
      ]
    })
  })

  it('creates with all optional fields', async () => {
    const tx = {
      block: {
        create: vi.fn().mockResolvedValue({
          id: 'customId',
          typename: 'StepBlock',
          parentOrder: 3,
          journeyId: 'journeyId',
          parentBlockId: null,
          locked: true,
          nextBlockId: 'nextStepId',
          x: 100,
          y: 200,
          journey: { id: 'journeyId' }
        }),
        findMany: vi.fn().mockResolvedValue([{}, {}, {}])
      },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    }
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const fullInput = {
      ...input,
      id: 'customId',
      locked: true,
      nextBlockId: 'nextStepId',
      x: 100,
      y: 200
    }

    const result = await authClient({
      document: STEP_BLOCK_CREATE,
      variables: { input: fullInput }
    })

    expect(tx.block.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id: 'customId',
          typename: 'StepBlock',
          locked: true,
          nextBlock: { connect: { id: 'nextStepId' } },
          x: 100,
          y: 200,
          parentOrder: 3
        })
      })
    )

    expect(result).toEqual({
      data: {
        stepBlockCreate: expect.objectContaining({
          id: 'customId',
          locked: true,
          nextBlockId: 'nextStepId',
          x: 100,
          y: 200,
          parentOrder: 3
        })
      }
    })
  })
})

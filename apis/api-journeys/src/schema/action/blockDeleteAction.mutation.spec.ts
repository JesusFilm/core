import { vi } from 'vitest'

import { getClient } from '../../../test/client'
import { mockJourneyRead } from '../../../test/journeyReadFixture'
import { prismaMock } from '../../../test/prismaMock'
import { graphql } from '../../lib/graphql/subgraphGraphql'
import { recalculateJourneyCustomizable } from '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'

vi.mock(
  '../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
)

describe('blockDeleteAction mutation', () => {
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: { id: 'testUserId' } }
  })

  const MUTATION = graphql(`
    mutation BlockDeleteAction($id: ID!) {
      blockDeleteAction(id: $id) {
        id
      }
    }
  `)

  const journeyWithAccess = {
    id: 'journeyId',
    template: false,
    status: 'published',
    userJourneys: [],
    team: { userTeams: [{ userId: 'testUserId', role: 'manager' }] }
  } as any

  const actionableBlock = {
    id: '1',
    typename: 'RadioOptionBlock',
    parentBlockId: 'parent-step-id',
    journeyId: 'journeyId',
    journey: journeyWithAccess,
    action: { parentBlockId: '1' }
  } as any

  beforeEach(() => {
    vi.clearAllMocks()
    mockJourneyRead()
  })

  describe('success', () => {
    it('deletes the block action and returns block', async () => {
      prismaMock.block.findUnique.mockResolvedValueOnce(actionableBlock)
      prismaMock.action.deleteMany.mockResolvedValue({ count: 1 })

      const result = await authClient({
        document: MUTATION,
        variables: { id: actionableBlock.id }
      })

      expect(prismaMock.action.deleteMany).toHaveBeenCalledWith({
        where: { parentBlockId: actionableBlock.id }
      })

      expect(recalculateJourneyCustomizable).toHaveBeenCalledWith('journeyId')

      expect(result).toEqual({
        data: { blockDeleteAction: { id: actionableBlock.id } }
      })
    })

    it('does nothing if there is no action and returns block', async () => {
      const noActionBlock = { ...actionableBlock, action: null }
      prismaMock.block.findUnique.mockResolvedValueOnce(noActionBlock)
      prismaMock.action.deleteMany.mockResolvedValue({ count: 0 })

      const result = await authClient({
        document: MUTATION,
        variables: { id: noActionBlock.id }
      })

      expect(prismaMock.action.delete).not.toHaveBeenCalled()

      expect(recalculateJourneyCustomizable).toHaveBeenCalledWith('journeyId')

      expect(result).toEqual({
        data: { blockDeleteAction: { id: noActionBlock.id } }
      })
    })
  })

  describe('errors', () => {
    it('returns error if block not found', async () => {
      prismaMock.block.findUnique.mockResolvedValueOnce(null)

      const result = await authClient({
        document: MUTATION,
        variables: { id: 'missing' }
      })

      expect(result).toEqual({
        data: null,
        errors: [expect.objectContaining({ message: 'block not found' })]
      })
    })

    it('returns error if not authorized', async () => {
      const noAccessBlock = {
        ...actionableBlock,
        journey: { ...journeyWithAccess, team: { userTeams: [] } }
      }
      prismaMock.block.findUnique.mockResolvedValueOnce(noAccessBlock)

      const result = await authClient({
        document: MUTATION,
        variables: { id: noAccessBlock.id }
      })

      expect(result).toEqual({
        data: null,
        errors: [
          expect.objectContaining({
            message: 'user is not allowed to update block'
          })
        ]
      })
    })

    it('returns error if block does not support actions', async () => {
      const wrongBlock = { ...actionableBlock, typename: 'ImageBlock' }
      prismaMock.block.findUnique.mockResolvedValueOnce(wrongBlock)

      const result = await authClient({
        document: MUTATION,
        variables: { id: wrongBlock.id }
      })

      expect(result).toEqual({
        data: null,
        errors: [
          expect.objectContaining({
            message: 'This block does not support actions'
          })
        ]
      })
    })
  })
})

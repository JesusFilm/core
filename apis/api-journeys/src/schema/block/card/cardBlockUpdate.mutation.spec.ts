import { type MockedFunction, vi } from 'vitest'

import { getClient } from '../../../../test/client'
import { mockJourneyRead } from '../../../../test/journeyReadFixture'
import { createTransactionMock, prismaMock } from '../../../../test/prismaMock'
import { Action, ability } from '../../../lib/auth/ability'
import { fetchBlockWithJourneyAcl } from '../../../lib/auth/fetchBlockWithJourneyAcl'
import { graphql } from '../../../lib/graphql/subgraphGraphql'

vi.mock('../../../lib/auth/ability', () => ({
  Action: { Update: 'update' },
  ability: vi.fn(),
  subject: vi.fn((type, object) => ({ subject: type, object }))
}))

vi.mock('../../../lib/auth/fetchBlockWithJourneyAcl', () => ({
  fetchBlockWithJourneyAcl: vi.fn()
}))

describe('cardBlockUpdate', () => {
  const mockUser = { id: 'userId' }
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const CARD_BLOCK_UPDATE = graphql(`
    mutation CardBlockUpdate($id: ID!, $input: CardBlockUpdateInput!) {
      cardBlockUpdate(id: $id, input: $input) {
        id
        journeyId
        parentBlockId
        parentOrder
        backgroundColor
        fullscreen
        showAssistant
        expandChatByDefault
      }
    }
  `)
  const mockAbility = ability as MockedFunction<typeof ability>

  const id = 'blockId'
  const input = {
    backgroundColor: '#FF0000'
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockJourneyRead()
    prismaMock.block.findMany.mockResolvedValue([])
    prismaMock.block.findFirst.mockResolvedValue({
      id,
      typename: 'CardBlock',
      journeyId: 'journeyId',
      parentBlockId: 'parentId',
      parentOrder: 0,
      backgroundColor: '#FF0000',
      fullscreen: false
    } as any)
  })

  it('updates card block when authorized', async () => {
    ;(fetchBlockWithJourneyAcl as any).mockResolvedValue({
      id,
      journeyId: 'journeyId',
      journey: { id: 'journeyId' }
    })
    mockAbility.mockReturnValue(true)

    const tx = createTransactionMock({
      block: {
        update: vi.fn().mockResolvedValue({
          id,
          typename: 'CardBlock',
          journeyId: 'journeyId',
          parentBlockId: 'parentId',
          parentOrder: 0,
          backgroundColor: '#FF0000',
          fullscreen: false
        })
      },
      action: { upsert: vi.fn(), delete: vi.fn() },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    })
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: CARD_BLOCK_UPDATE,
      variables: { id, input }
    })

    expect(fetchBlockWithJourneyAcl).toHaveBeenCalledWith(id)
    expect(mockAbility).toHaveBeenCalledWith(
      Action.Update,
      { subject: 'Journey', object: { id: 'journeyId' } },
      expect.any(Object)
    )
    expect(tx.block.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id },
        data: expect.objectContaining({
          backgroundColor: '#FF0000'
        })
      })
    )
    expect(tx.journey.update).toHaveBeenCalled()

    expect(result).toEqual({
      data: {
        cardBlockUpdate: expect.objectContaining({
          id,
          journeyId: 'journeyId',
          backgroundColor: '#FF0000',
          fullscreen: false
        })
      }
    })
  })

  it('returns FORBIDDEN if unauthorized', async () => {
    ;(fetchBlockWithJourneyAcl as any).mockResolvedValue({
      id,
      journeyId: 'journeyId',
      journey: { id: 'journeyId' }
    })
    mockAbility.mockReturnValue(false)

    const result = await authClient({
      document: CARD_BLOCK_UPDATE,
      variables: { id, input }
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

  it('updates card block with all optional fields', async () => {
    ;(fetchBlockWithJourneyAcl as any).mockResolvedValue({
      id,
      journeyId: 'journeyId',
      journey: { id: 'journeyId' }
    })
    mockAbility.mockReturnValue(true)

    const tx = createTransactionMock({
      block: {
        update: vi.fn().mockResolvedValue({
          id,
          typename: 'CardBlock',
          journeyId: 'journeyId',
          parentBlockId: 'newParentId',
          parentOrder: 0,
          backgroundColor: '#00FF00',
          backdropBlur: 10,
          coverBlockId: 'coverId',
          fullscreen: true,
          themeMode: 'dark',
          themeName: 'base',
          showAssistant: true,
          expandChatByDefault: true
        })
      },
      action: { upsert: vi.fn(), delete: vi.fn() },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    })
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))
    prismaMock.block.findFirst.mockResolvedValue({
      id: 'newParentId',
      journeyId: 'journeyId'
    } as any)

    const fullInput = {
      parentBlockId: 'newParentId',
      coverBlockId: 'coverId',
      backgroundColor: '#00FF00',
      backdropBlur: 10,
      fullscreen: true,
      themeMode: 'dark' as const,
      themeName: 'base' as const,
      showAssistant: true,
      expandChatByDefault: true
    }

    const result = await authClient({
      document: CARD_BLOCK_UPDATE,
      variables: { id, input: fullInput }
    })

    expect(tx.block.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          backgroundColor: '#00FF00',
          backdropBlur: 10,
          coverBlockId: 'coverId',
          fullscreen: true,
          themeMode: 'dark',
          themeName: 'base',
          showAssistant: true,
          expandChatByDefault: true
        })
      })
    )

    expect(result).toEqual({
      data: {
        cardBlockUpdate: expect.objectContaining({
          id,
          journeyId: 'journeyId',
          backgroundColor: '#00FF00',
          fullscreen: true,
          showAssistant: true,
          expandChatByDefault: true
        })
      }
    })
  })

  it('persists expandChatByDefault even when showAssistant is false (frontend owns the no-op semantics)', async () => {
    ;(fetchBlockWithJourneyAcl as any).mockResolvedValue({
      id,
      journeyId: 'journeyId',
      journey: { id: 'journeyId' }
    })
    mockAbility.mockReturnValue(true)

    const tx = createTransactionMock({
      block: {
        update: vi.fn().mockResolvedValue({
          id,
          typename: 'CardBlock',
          journeyId: 'journeyId',
          parentBlockId: 'parentId',
          parentOrder: 0,
          backgroundColor: '#FF0000',
          fullscreen: false,
          showAssistant: false,
          expandChatByDefault: true
        })
      },
      action: { upsert: vi.fn(), delete: vi.fn() },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    })
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: CARD_BLOCK_UPDATE,
      variables: {
        id,
        input: { showAssistant: false, expandChatByDefault: true }
      }
    })

    expect(tx.block.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          showAssistant: false,
          expandChatByDefault: true
        })
      })
    )
    expect(result).toEqual({
      data: {
        cardBlockUpdate: expect.objectContaining({
          showAssistant: false,
          expandChatByDefault: true
        })
      }
    })
  })
})

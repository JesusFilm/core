import { type MockedFunction, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'

import { Block } from '@core/prisma/journeys/client'

import { prismaMock } from '../../../test/prismaMock'
import { ability } from '../../lib/auth/ability'
import { fetchJourneyWithAclIncludes } from '../../lib/auth/fetchJourneyWithAclIncludes'

import {
  authorizeBlockCreate,
  removeExistingCover,
  reorderBlock,
  validateParentBlock
} from './service'

vi.mock('../../lib/auth/ability', () => ({
  Action: { Update: 'update' },
  ability: vi.fn(),
  subject: vi.fn((type, object) => ({ subject: type, object }))
}))

vi.mock('../../lib/auth/fetchJourneyWithAclIncludes', () => ({
  fetchJourneyWithAclIncludes: vi.fn()
}))
const mockAbility = ability as MockedFunction<typeof ability>

describe('authorizeBlockCreate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('resolves when user is authorized', async () => {
    ;(fetchJourneyWithAclIncludes as any).mockResolvedValue({ id: 'journeyId' })
    mockAbility.mockReturnValue(true)

    await expect(
      authorizeBlockCreate('journeyId', { id: 'userId' } as any)
    ).resolves.toBeUndefined()

    expect(fetchJourneyWithAclIncludes).toHaveBeenCalledWith('journeyId')
    expect(mockAbility).toHaveBeenCalledWith(
      'update',
      { subject: 'Journey', object: { id: 'journeyId' } },
      { id: 'userId' }
    )
  })

  it('throws FORBIDDEN when user is not authorized', async () => {
    ;(fetchJourneyWithAclIncludes as any).mockResolvedValue({ id: 'journeyId' })
    mockAbility.mockReturnValue(false)

    await expect(
      authorizeBlockCreate('journeyId', { id: 'userId' } as any)
    ).rejects.toThrow('user is not allowed to create block')
  })
})

describe('validateParentBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('resolves when parent block exists in journey', async () => {
    prismaMock.block.findFirst.mockResolvedValue({
      id: 'parentId',
      journeyId: 'journeyId'
    } as any)

    await expect(
      validateParentBlock('parentId', 'journeyId')
    ).resolves.toBeUndefined()

    expect(prismaMock.block.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'parentId',
        journeyId: 'journeyId',
        deletedAt: null
      }
    })
  })

  it('throws BAD_USER_INPUT when parent block not found', async () => {
    prismaMock.block.findFirst.mockResolvedValue(null)

    await expect(
      validateParentBlock('wrongParentId', 'journeyId')
    ).rejects.toThrow('parent block not found in journey')
  })

  it('throws BAD_USER_INPUT when parent block belongs to different journey', async () => {
    prismaMock.block.findFirst.mockResolvedValue(null)

    await expect(
      validateParentBlock('parentId', 'differentJourneyId')
    ).rejects.toThrow('parent block not found in journey')

    expect(prismaMock.block.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'parentId',
        journeyId: 'differentJourneyId',
        deletedAt: null
      }
    })
  })
})

describe('removeExistingCover', () => {
  it('refuses to remove a cover belonging to a different journey', async () => {
    const coverBlock = mock<Block>({ journeyId: 'otherJourney' })
    prismaMock.block.findUnique.mockResolvedValue(
      mock<Block & { coverBlock: Block }>({ coverBlock })
    )

    await expect(
      removeExistingCover(prismaMock, 'card', 'journeyId')
    ).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' }
    })
    expect(prismaMock.block.update).not.toHaveBeenCalled()
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })

  it('leaves an already deleted cover untouched', async () => {
    const coverBlock = mock<Block>({
      journeyId: 'journeyId',
      deletedAt: new Date()
    })
    prismaMock.block.findUnique.mockResolvedValue(
      mock<Block & { coverBlock: Block }>({ coverBlock })
    )

    await removeExistingCover(prismaMock, 'card', 'journeyId')
    expect(prismaMock.block.update).not.toHaveBeenCalled()
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })

  it('stops if the card is no longer available in the transaction', async () => {
    prismaMock.block.findUnique.mockResolvedValue(null)

    await expect(
      removeExistingCover(prismaMock, 'card', 'journeyId')
    ).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' }
    })
    expect(prismaMock.block.update).not.toHaveBeenCalled()
  })

  it('allows the first cover without removing a block', async () => {
    prismaMock.block.findUnique.mockResolvedValue(
      mock<Block & { coverBlock: null }>({ coverBlock: null })
    )
    await removeExistingCover(prismaMock, 'card', 'journeyId')
    expect(prismaMock.block.update).not.toHaveBeenCalled()
  })
})

describe('reorderBlock', () => {
  const block = {
    id: 'blockId',
    journeyId: 'journeyId',
    parentBlockId: 'parentId',
    parentOrder: 0,
    typename: 'ImageBlock',
    action: null
  } as any

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns empty array when block has no parentOrder', async () => {
    const result = await reorderBlock(
      { ...block, parentOrder: null },
      1,
      prismaMock
    )

    expect(result).toEqual([])
    expect(prismaMock.block.findMany).not.toHaveBeenCalled()
    expect(prismaMock.block.update).not.toHaveBeenCalled()
  })

  it('reorders sibling blocks with the block at the given position', async () => {
    const sibling1 = { ...block, id: 'sibling1', parentOrder: 0 }
    const sibling2 = { ...block, id: 'sibling2', parentOrder: 1 }
    prismaMock.block.findMany.mockResolvedValue([sibling1, sibling2])
    prismaMock.block.update
      .mockResolvedValueOnce({ ...sibling1, parentOrder: 0 })
      .mockResolvedValueOnce({ ...block, parentOrder: 1 })
      .mockResolvedValueOnce({ ...sibling2, parentOrder: 2 })

    const result = await reorderBlock(block, 1, prismaMock)

    expect(prismaMock.block.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          journeyId: 'journeyId',
          parentBlockId: 'parentId',
          parentOrder: { not: null },
          deletedAt: null,
          id: { not: 'blockId' }
        }),
        orderBy: { parentOrder: 'asc' },
        include: { action: true }
      })
    )
    expect(prismaMock.block.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'sibling1' },
      data: { parentOrder: 0 },
      include: { action: true }
    })
    expect(prismaMock.block.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'blockId' },
      data: { parentOrder: 1 },
      include: { action: true }
    })
    expect(prismaMock.block.update).toHaveBeenNthCalledWith(3, {
      where: { id: 'sibling2' },
      data: { parentOrder: 2 },
      include: { action: true }
    })
    expect(result).toHaveLength(3)
  })

  it('queries StepBlocks (no parentBlockId) when block has none', async () => {
    const stepBlock = {
      ...block,
      typename: 'StepBlock',
      parentBlockId: null,
      parentOrder: 0
    }
    prismaMock.block.findMany.mockResolvedValue([])
    prismaMock.block.update.mockResolvedValueOnce({
      ...stepBlock,
      parentOrder: 0
    })

    await reorderBlock(stepBlock, 0, prismaMock)

    expect(prismaMock.block.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          journeyId: 'journeyId',
          typename: 'StepBlock',
          parentOrder: { not: null },
          deletedAt: null,
          id: { not: 'blockId' }
        })
      })
    )
  })
})

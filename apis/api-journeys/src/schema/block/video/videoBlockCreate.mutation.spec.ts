import { type MockedFunction, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'

import { Block, Prisma } from '@core/prisma/journeys/client'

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

describe('videoBlockCreate', () => {
  const mockUser = { id: 'userId' }
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const VIDEO_BLOCK_CREATE = graphql(`
    mutation VideoBlockCreate($input: VideoBlockCreateInput!) {
      videoBlockCreate(input: $input) {
        id
        journeyId
        parentBlockId
        videoId
        videoVariantLanguageId
        source
        title
        description
        image
        duration
        objectFit
        startAt
        endAt
        muted
        autoplay
        fullsize
        posterBlockId
        showGeneratedSubtitles
        notes
      }
    }
  `)
  const mockAbility = ability as MockedFunction<typeof ability>

  const input = {
    journeyId: 'journeyId',
    parentBlockId: 'parentId',
    videoId: 'videoId',
    videoVariantLanguageId: 'langId',
    source: 'internal' as const,
    title: 'Title',
    description: 'Desc',
    image: 'img',
    duration: 120,
    objectFit: 'fill' as const,
    startAt: 0,
    endAt: 120,
    muted: true,
    autoplay: true,
    fullsize: false,
    posterBlockId: 'posterId',
    notes: 'intro video'
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchJourneyWithAclIncludes).mockResolvedValue(journeyWithAcl())
    mockAbility.mockReturnValue(true)
    prismaMock.block.findFirst.mockResolvedValue(
      mock<Block>({ id: 'parentId', journeyId: input.journeyId })
    )
    prismaMock.block.findMany.mockResolvedValue([])
  })

  it('rejects a parent outside the journey before writing', async () => {
    prismaMock.block.findFirst.mockResolvedValue(null)

    const result = await authClient({
      document: VIDEO_BLOCK_CREATE,
      variables: { input: { ...input, isCover: true } }
    })

    expect(result).toMatchObject({
      errors: [{ extensions: { code: 'BAD_USER_INPUT' } }]
    })
    expect(prismaMock.block.findFirst).toHaveBeenCalledWith({
      where: {
        id: input.parentBlockId,
        journeyId: input.journeyId,
        deletedAt: null
      }
    })
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('creates video block when authorized', async () => {
    const tx = {
      block: {
        create: vi.fn().mockResolvedValue({
          id: 'blockId',
          ...input,
          typename: 'VideoBlock',
          parentOrder: 0,
          journey: { id: 'journeyId' }
        }),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([])
      },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    }
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: VIDEO_BLOCK_CREATE,
      variables: { input }
    })

    expect(prismaMock.block.findFirst).toHaveBeenCalledWith({
      where: {
        id: input.posterBlockId,
        journeyId: input.journeyId,
        deletedAt: null
      }
    })
    expect(fetchJourneyWithAclIncludes).toHaveBeenCalledWith('journeyId')
    expect(mockAbility).toHaveBeenCalledWith(
      Action.Update,
      {
        subject: 'Journey',
        object: expect.objectContaining({ id: 'journeyId' })
      },
      expect.any(Object)
    )
    expect(tx.block.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          typename: 'VideoBlock',
          journey: { connect: { id: 'journeyId' } },
          parentBlock: { connect: { id: 'parentId' } },
          posterBlock: { connect: { id: input.posterBlockId } }
        })
      })
    )
    expect(tx.journey.update).toHaveBeenCalled()

    expect(result).toEqual({
      data: {
        videoBlockCreate: expect.objectContaining({
          id: 'blockId',
          journeyId: 'journeyId',
          notes: 'intro video'
        })
      }
    })
  })

  it('rejects a poster outside the journey before replacing a cover', async () => {
    prismaMock.block.findFirst
      .mockResolvedValueOnce(mock<Block>({ id: input.parentBlockId }))
      .mockResolvedValueOnce(null)

    const result = await authClient({
      document: VIDEO_BLOCK_CREATE,
      variables: { input: { ...input, isCover: true } }
    })

    expect(result).toMatchObject({
      errors: [{ extensions: { code: 'BAD_USER_INPUT' } }]
    })
    expect(prismaMock.block.findFirst).toHaveBeenCalledWith({
      where: {
        id: input.posterBlockId,
        journeyId: input.journeyId,
        deletedAt: null
      }
    })
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('replaces a video cover on the same journey without a poster', async () => {
    const oldCover = mock<Block>({
      id: 'oldCover',
      journeyId: input.journeyId,
      parentBlockId: input.parentBlockId
    })
    const tx = mockDeep<Prisma.TransactionClient>()
    tx.block.findUnique.mockResolvedValue(
      mock<Block & { coverBlock: Block }>({ coverBlock: oldCover })
    )
    tx.block.update.mockResolvedValue(oldCover)
    tx.block.findMany.mockResolvedValue([])
    tx.block.create.mockResolvedValue(
      mock<Block>({
        ...input,
        id: 'videoCover',
        typename: 'VideoBlock',
        parentOrder: null,
        posterBlockId: null
      })
    )
    tx.block.findFirst.mockResolvedValue(null)
    prismaMock.$transaction.mockImplementation(async (cb) => await cb(tx))

    const result = await authClient({
      document: VIDEO_BLOCK_CREATE,
      variables: { input: { ...input, isCover: true, posterBlockId: null } }
    })

    expect(result).toMatchObject({
      data: { videoBlockCreate: { id: 'videoCover' } }
    })
    expect(prismaMock.block.findFirst).toHaveBeenCalledTimes(1)
    expect(tx.block.update).toHaveBeenCalledWith({
      where: { id: oldCover.id },
      data: { deletedAt: expect.any(String) }
    })
    expect(tx.block.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          parentOrder: null,
          coverBlockParent: { connect: { id: input.parentBlockId } },
          posterBlock: undefined
        })
      })
    )
  })

  it('returns FORBIDDEN if unauthorized', async () => {
    mockAbility.mockReturnValue(false)

    const result = await authClient({
      document: VIDEO_BLOCK_CREATE,
      variables: { input }
    })

    expect(prismaMock.block.findFirst).not.toHaveBeenCalled()
    expect(fetchJourneyWithAclIncludes).toHaveBeenCalledWith('journeyId')
    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'user is not allowed to create block'
        })
      ]
    })
  })
})

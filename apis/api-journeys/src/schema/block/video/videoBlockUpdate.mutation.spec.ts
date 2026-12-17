import { type MockedFunction, vi } from 'vitest'

import { getClient } from '../../../../test/client'
import { mockJourneyRead } from '../../../../test/journeyReadFixture'
import { createTransactionMock, prismaMock } from '../../../../test/prismaMock'
import { Action, ability } from '../../../lib/auth/ability'
import { fetchBlockWithJourneyAcl } from '../../../lib/auth/fetchBlockWithJourneyAcl'
import { graphql } from '../../../lib/graphql/subgraphGraphql'
import { recalculateJourneyCustomizable } from '../../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'

vi.mock(
  '../../../lib/recalculateJourneyCustomizable/recalculateJourneyCustomizable'
)

vi.mock('../../../lib/auth/ability', () => ({
  Action: { Update: 'update' },
  ability: vi.fn(),
  subject: vi.fn((type, object) => ({ subject: type, object }))
}))

vi.mock('../../../lib/auth/fetchBlockWithJourneyAcl', () => ({
  fetchBlockWithJourneyAcl: vi.fn()
}))

vi.mock('./service', async () => {
  return {
    ...(await vi.importActual('./service')),
    fetchFieldsFromYouTube: vi.fn()
  }
})

type VideoBlockUpdateResult = {
  data?: { videoBlockUpdate: { notes: string | null } }
}

describe('videoBlockUpdate', () => {
  const mockUser = { id: 'userId' }
  const authClient = getClient({
    headers: { authorization: 'token' },
    context: { currentUser: mockUser }
  })

  const VIDEO_BLOCK_UPDATE = graphql(`
    mutation VideoBlockUpdate($id: ID!, $input: VideoBlockUpdateInput!) {
      videoBlockUpdate(id: $id, input: $input) {
        id
        journeyId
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
        videoId
        videoVariantLanguageId
        posterBlockId
        parentBlockId
        showGeneratedSubtitles
        notes
        subtitleLanguage {
          id
        }
      }
    }
  `)
  const mockAbility = ability as MockedFunction<typeof ability>

  const id = 'blockId'
  const input = {
    parentBlockId: 'parentId',
    videoId: 'videoId2',
    videoVariantLanguageId: 'langId2',
    posterBlockId: 'poster2',
    title: 'New Title',
    description: 'New Desc',
    image: 'newImage',
    duration: 222,
    objectFit: 'fill' as const,
    startAt: 3,
    endAt: 221,
    muted: false,
    autoplay: true,
    fullsize: true
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockJourneyRead()
    prismaMock.block.findMany.mockResolvedValue([])
  })

  it('updates video block when authorized', async () => {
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
          journeyId: 'journeyId',
          typename: 'VideoBlock',
          subtitleLanguage: null,
          notes: null,
          ...input
        })
      },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    })
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: VIDEO_BLOCK_UPDATE,
      variables: { id, input }
    })

    // no direct fetch call; ACL helper used internally
    expect(mockAbility).toHaveBeenCalledWith(
      Action.Update,
      { subject: 'Journey', object: { id: 'journeyId' } },
      expect.any(Object)
    )
    expect(tx.block.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id } })
    )
    expect(tx.journey.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'journeyId' }
      })
    )

    expect(recalculateJourneyCustomizable).toHaveBeenCalledWith('journeyId')

    expect(result).toEqual({
      data: {
        videoBlockUpdate: expect.objectContaining({
          id,
          journeyId: 'journeyId'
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
      document: VIDEO_BLOCK_UPDATE,
      variables: { id, input }
    })

    expect(result).toEqual({
      data: null,
      errors: [
        expect.objectContaining({
          message: 'user is not allowed to update video block'
        })
      ]
    })
  })

  it('updates and returns notes when notes is set', async () => {
    ;(fetchBlockWithJourneyAcl as any).mockResolvedValue({
      id,
      journeyId: 'journeyId',
      journey: { id: 'journeyId' }
    })
    mockAbility.mockReturnValue(true)

    const notesInput = { notes: 'test trailer note' }
    const tx = createTransactionMock({
      block: {
        update: vi.fn().mockResolvedValue({
          id,
          journeyId: 'journeyId',
          typename: 'VideoBlock',
          subtitleLanguage: null,
          ...input,
          ...notesInput
        })
      },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    })
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: VIDEO_BLOCK_UPDATE,
      variables: { id, input: { ...input, ...notesInput } }
    })

    expect(
      (result as VideoBlockUpdateResult).data?.videoBlockUpdate.notes
    ).toBe('test trailer note')
    expect(tx.block.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id },
        data: expect.objectContaining({ notes: 'test trailer note' })
      })
    )
  })

  it('clears notes when notes is set to empty string', async () => {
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
          journeyId: 'journeyId',
          typename: 'VideoBlock',
          subtitleLanguage: null,
          notes: null,
          ...input
        })
      },
      journey: { update: vi.fn().mockResolvedValue({ id: 'journeyId' }) }
    })
    prismaMock.$transaction.mockImplementation(async (cb: any) => await cb(tx))

    const result = await authClient({
      document: VIDEO_BLOCK_UPDATE,
      variables: { id, input: { ...input, notes: '' } }
    })

    expect(
      (result as VideoBlockUpdateResult).data?.videoBlockUpdate.notes
    ).toBeNull()
    expect(tx.block.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id },
        data: expect.objectContaining({ notes: null })
      })
    )
  })
})

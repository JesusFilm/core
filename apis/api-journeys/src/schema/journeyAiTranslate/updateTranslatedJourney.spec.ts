import { mockDeep } from 'vitest-mock-extended'

import { Prisma } from '@core/prisma/journeys/client'

import { prismaMock } from '../../../test/prismaMock'
import { graphqlRequest } from '../../lib/gateway/graphqlRequest'

import { updateTranslatedJourney } from './updateTranslatedJourney'

vi.mock('../../lib/gateway/graphqlRequest', () => ({ graphqlRequest: vi.fn() }))

type TranslationJourney = Parameters<
  typeof updateTranslatedJourney
>[0]['journey']
type TranslationBlock = TranslationJourney['blocks'][number]

function block(overrides: Partial<TranslationBlock>): TranslationBlock {
  return {
    id: 'icon',
    typename: 'IconBlock',
    startIconId: null,
    endIconId: null,
    name: 'ArrowForwardRounded',
    deletedAt: null,
    ...overrides
  }
}

function journey(blocks = [block({})]): TranslationJourney {
  return {
    id: 'translated-copy',
    languageId: '529',
    blocks: [
      block({
        id: 'button',
        typename: 'ButtonBlock',
        startIconId: 'icon',
        name: null
      }),
      ...blocks
    ]
  }
}

const data = { title: 'Translated title', languageId: '22658' }
const tx = mockDeep<Prisma.TransactionClient>()

describe('updateTranslatedJourney', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(graphqlRequest).mockResolvedValue({
      sourceLanguage: { bcp47: 'en' },
      targetLanguage: { bcp47: 'ar' }
    })
    tx.block.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.$transaction.mockImplementation(
      async (callback) => await callback(tx)
    )
  })

  it.each([
    ['ArrowForwardRounded', 'ArrowBackRounded'],
    ['ArrowBackRounded', 'ArrowForwardRounded'],
    ['ChevronRightRounded', 'ChevronLeftRounded'],
    ['ChevronLeftRounded', 'ChevronRightRounded'],
    ['ArrowRightContained2', 'ArrowLeftContained2'],
    ['ArrowLeftContained2', 'ArrowRightContained2']
  ])('persists %s as %s on the translated copy', async (original, opposite) => {
    const source = journey([block({ name: original })])
    const snapshot = structuredClone(source)

    await updateTranslatedJourney({ journey: source, data })

    expect(tx.block.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'icon',
        journeyId: 'translated-copy',
        typename: 'IconBlock',
        deletedAt: null,
        name: original
      },
      data: { name: opposite }
    })
    expect(tx.journey.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'translated-copy' },
      data,
      include: { blocks: true, journeyCustomizationFields: true }
    })
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
    expect(source).toEqual(snapshot)
    expect(graphqlRequest).toHaveBeenCalledWith(expect.any(String), {
      sourceId: '529',
      targetId: '22658'
    })
  })

  it('changes both button icons while preserving other icons and button properties', async () => {
    const source = journey([
      block({ name: 'ChevronRightRounded' }),
      block({ id: 'end', name: 'ArrowLeftContained2' }),
      block({ id: 'standalone', name: 'ArrowForwardRounded' }),
      block({ id: 'nondirectional', name: 'Home4' })
    ])
    source.blocks[0].endIconId = 'end'
    source.blocks.push(
      block({
        id: 'other-button',
        typename: 'ButtonBlock',
        startIconId: 'nondirectional'
      })
    )

    await updateTranslatedJourney({ journey: source, data })

    expect(tx.block.updateMany).toHaveBeenCalledTimes(2)
    expect(tx.block.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'end',
          name: 'ArrowLeftContained2'
        }),
        data: { name: 'ArrowRightContained2' }
      })
    )
    expect(tx.block.update).not.toHaveBeenCalled()
    expect(tx.action.update).not.toHaveBeenCalled()
  })

  it.each([
    ['en', 'es'],
    ['ar', 'en'],
    ['ar', 'fa'],
    ['he', 'he']
  ])(
    'preserves icon values for %s to %s translation',
    async (source, target) => {
      vi.mocked(graphqlRequest).mockResolvedValue({
        sourceLanguage: { bcp47: source },
        targetLanguage: { bcp47: target }
      })
      await updateTranslatedJourney({ journey: journey(), data })
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
      expect(prismaMock.journey.update).toHaveBeenCalledWith(
        expect.objectContaining({ data })
      )
    }
  )

  it.each(['ar-EG', 'fa', 'he', 'ur', 'ps'])(
    'uses the shared direction rules for %s',
    async (locale) => {
      vi.mocked(graphqlRequest).mockResolvedValue({
        sourceLanguage: { bcp47: 'en' },
        targetLanguage: { bcp47: locale }
      })
      await updateTranslatedJourney({ journey: journey(), data })
      expect(tx.block.updateMany).toHaveBeenCalledTimes(1)
    }
  )

  it('does not flip icons again when retrying the target language', async () => {
    await updateTranslatedJourney({
      journey: { ...journey(), languageId: '22658' },
      data
    })
    expect(graphqlRequest).not.toHaveBeenCalled()
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it.each([
    [block({ name: 'Home4' })],
    [block({ name: null })],
    [block({ typename: 'TypographyBlock' })],
    [block({ deletedAt: new Date() })],
    [block({ id: 'unattached' })]
  ])(
    'leaves unsupported, deleted and unattached icons unchanged',
    async (...blocks) => {
      await updateTranslatedJourney({ journey: journey(blocks), data })
      expect(graphqlRequest).not.toHaveBeenCalled()
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
    }
  )

  it('does not change the icons of a deleted button', async () => {
    const source = journey()
    source.blocks[0].deletedAt = new Date()
    await updateTranslatedJourney({ journey: source, data })
    expect(graphqlRequest).not.toHaveBeenCalled()
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it.each([
    { sourceLanguage: null, targetLanguage: { bcp47: 'ar' } },
    { sourceLanguage: { bcp47: null }, targetLanguage: { bcp47: 'ar' } },
    { sourceLanguage: { bcp47: 'en' }, targetLanguage: { bcp47: null } }
  ])(
    'does not guess when language direction metadata is missing',
    async (languages) => {
      vi.mocked(graphqlRequest).mockResolvedValue(languages)
      await updateTranslatedJourney({ journey: journey(), data })
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
    }
  )

  it('stops before persisting icons or language when metadata lookup fails', async () => {
    vi.mocked(graphqlRequest).mockRejectedValue(
      new Error('gateway unavailable')
    )
    await expect(
      updateTranslatedJourney({ journey: journey(), data })
    ).rejects.toThrow('gateway unavailable')
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('propagates a failed language write from the same transaction as the icons', async () => {
    tx.journey.update.mockRejectedValueOnce(new Error('write failed'))
    await expect(
      updateTranslatedJourney({ journey: journey(), data })
    ).rejects.toThrow('write failed')
    expect(tx.block.updateMany).toHaveBeenCalled()
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    expect(prismaMock.journey.update).not.toHaveBeenCalled()
  })
})

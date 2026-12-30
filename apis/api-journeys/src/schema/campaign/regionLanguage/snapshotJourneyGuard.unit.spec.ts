import { campaignFactory } from '../../../../test/campaignFactory'
import { campaignRegionLanguageWithAcl } from '../../../../test/campaignRegionFactory'
import { fakeCampaignWrite } from '../../../../test/campaignWrite'
import { prismaMock } from '../../../../test/prismaMock'
import type { AuthenticatedContext } from '../../authScopes'
import { builder } from '../../builder'
import {
  parseJourneyLink,
  resolveJourneyId,
  resolveShareLanguageJourney
} from '../journeyLink'

import { authorizeRegionLanguageUpdate } from './service'

import './campaignRegionLanguageSnapshotRefresh.mutation'
import './campaignRegionLanguageUpdate.mutation'

vi.mock('../../builder', async () => {
  const { fieldBuilderMock } = await vi.importActual<
    typeof import('@core/yoga/fieldBuilder.mock')
  >('@core/yoga/fieldBuilder.mock')
  return { builder: fieldBuilderMock() }
})
vi.mock('../campaignRegionLanguage', () => ({
  CampaignRegionLanguageRef: 'CampaignRegionLanguage'
}))
vi.mock('./inputs', () => ({
  CampaignRegionLanguageUpdateInput: 'CampaignRegionLanguageUpdateInput'
}))
vi.mock('../campaignWrite', () => ({ campaignWrite: vi.fn() }))
vi.mock('../journeyLink', () => ({
  parseJourneyLink: vi.fn(() => ({ slug: 'previewed-slug' })),
  resolveJourneyId: vi.fn(),
  resolveShareLanguageJourney: vi.fn()
}))
vi.mock('./service', () => ({ authorizeRegionLanguageUpdate: vi.fn() }))

const { resolve } = builder as unknown as ReturnType<
  typeof import('@core/yoga/fieldBuilder.mock').fieldBuilderMock
>
const context: AuthenticatedContext = {
  type: 'authenticated',
  user: {
    id: 'userId',
    firstName: 'Editor',
    email: 'editor@example.com',
    emailVerified: true
  },
  currentRoles: []
}
type SnapshotArgs = {
  id: string
  expectedJourneyId?: string | null
  expectedUrlJourneyId?: string
  input?: {
    title?: string
    description?: string
    snapshotEdited?: boolean
    url?: string
  }
}
const refresh = resolve<
  [object, null, SnapshotArgs, AuthenticatedContext],
  Promise<unknown>
>('campaignRegionLanguageSnapshotRefresh')
const update = resolve<
  [object, null, SnapshotArgs, AuthenticatedContext],
  Promise<unknown>
>('campaignRegionLanguageUpdate')
const previous = {
  title: 'Previous snapshot title',
  description: 'Previous snapshot description',
  snapshotEdited: true
}
const journey = {
  id: 'journey-a',
  title: 'Journey A title',
  description: 'Journey A description'
}

describe('Share Language snapshot Journey guards', () => {
  beforeEach(() => {
    vi.mocked(authorizeRegionLanguageUpdate).mockReset()
    vi.mocked(resolveJourneyId).mockReset()
    fakeCampaignWrite(prismaMock)
    vi.mocked(authorizeRegionLanguageUpdate).mockResolvedValue(
      campaignRegionLanguageWithAcl(
        campaignFactory().withRegion('EUR').build(),
        'eurRegionId',
        '529',
        { journeyId: journey.id }
      )
    )
    vi.mocked(resolveJourneyId).mockResolvedValue(journey as never)
    prismaMock.campaignRegionLanguage.findUniqueOrThrow.mockResolvedValue({
      journeyId: journey.id
    } as never)
    prismaMock.campaignRegionLanguage.update.mockResolvedValue({
      id: 'eurRegionId-529',
      journeyId: journey.id,
      journey
    } as never)
  })

  it.each(['journey-b', null])(
    'rejects a refresh from a stale tab before reading Journey %s',
    async (journeyId) => {
      vi.mocked(authorizeRegionLanguageUpdate).mockResolvedValue(
        campaignRegionLanguageWithAcl(
          campaignFactory().withRegion('EUR').build(),
          'eurRegionId',
          '529',
          { journeyId }
        )
      )
      vi.mocked(resolveJourneyId).mockResolvedValue({
        ...journey,
        id: 'journey-b',
        title: 'Old Journey B title'
      } as never)
      prismaMock.campaignRegionLanguage.findUniqueOrThrow.mockResolvedValue({
        journeyId: 'journey-b'
      } as never)
      prismaMock.campaignRegionLanguage.update.mockResolvedValue({
        id: 'eurRegionId-529',
        journeyId: 'journey-b',
        journey: { ...journey, id: 'journey-b', title: 'Old Journey B title' }
      } as never)

      await expect(
        refresh(
          {},
          null,
          { id: 'eurRegionId-529', expectedJourneyId: journey.id },
          context
        )
      ).rejects.toMatchObject({
        message: 'another journey was just linked; refresh and try again',
        extensions: { code: 'CONFLICT', field: 'journeyId' }
      })
      expect(resolveJourneyId).not.toHaveBeenCalled()
      expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
    }
  )

  it.each([
    { journeyId: 'journey-b', code: 'CONFLICT' },
    { journeyId: null, code: 'BAD_USER_INPUT' }
  ])(
    'rejects a stale refresh without an expectation when the locked link is $journeyId',
    async ({ journeyId, code }) => {
      prismaMock.campaignRegionLanguage.findUniqueOrThrow.mockResolvedValue({
        journeyId
      } as never)

      await expect(
        refresh({}, null, { id: 'eurRegionId-529' }, context)
      ).rejects.toMatchObject({
        extensions: { code, field: 'journeyId' }
      })
      expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
    }
  )

  describe.each([
    {
      name: 'refresh',
      mutate: refresh,
      extra: {},
      expectedData: {
        title: journey.title,
        description: journey.description,
        snapshotEdited: false
      }
    },
    {
      name: 'snapshot-text undo',
      mutate: update,
      extra: { input: previous },
      expectedData: previous
    }
  ] as const)('$name', ({ mutate, extra, expectedData }) => {
    it.each(['journey-b', null])(
      'rejects a changed link under the write lock: %s',
      async (journeyId) => {
        prismaMock.campaignRegionLanguage.findUniqueOrThrow.mockResolvedValue({
          journeyId
        } as never)
        await expect(
          mutate(
            {},
            null,
            { id: 'eurRegionId-529', expectedJourneyId: journey.id, ...extra },
            context
          )
        ).rejects.toMatchObject({
          message: 'another journey was just linked; refresh and try again',
          extensions: { code: 'CONFLICT', field: 'journeyId' }
        })
        expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
      }
    )

    it('preserves the real result when the expected Journey is still linked', async () => {
      const result = await mutate(
        {},
        null,
        { id: 'eurRegionId-529', expectedJourneyId: journey.id, ...extra },
        context
      )
      expect(result).toMatchObject({ journeyId: journey.id, journey })
      expect(prismaMock.campaignRegionLanguage.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expectedData })
      )
    })

    it.each([undefined, null])(
      'preserves legacy callers with expected Journey %s',
      async (expectedJourneyId) => {
        await expect(
          mutate(
            {},
            null,
            { id: 'eurRegionId-529', expectedJourneyId, ...extra },
            context
          )
        ).resolves.toMatchObject({ journeyId: journey.id })
      }
    )

    it('preserves authorization refusals before checking the Journey link', async () => {
      const denied = new Error('user is not allowed to update share language')
      vi.mocked(authorizeRegionLanguageUpdate).mockRejectedValue(denied)
      await expect(
        mutate(
          {},
          null,
          { id: 'eurRegionId-529', expectedJourneyId: journey.id, ...extra },
          context
        )
      ).rejects.toBe(denied)
      expect(
        prismaMock.campaignRegionLanguage.findUniqueOrThrow
      ).not.toHaveBeenCalled()
      expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
    })
  })
})

describe('Share Language previewed URL Journey guard', () => {
  const url = 'https://your.nextstep.is/previewed-slug'

  beforeEach(() => {
    vi.mocked(authorizeRegionLanguageUpdate).mockReset()
    vi.mocked(resolveShareLanguageJourney).mockReset()
    fakeCampaignWrite(prismaMock)
    vi.mocked(authorizeRegionLanguageUpdate).mockResolvedValue(
      campaignRegionLanguageWithAcl(
        campaignFactory().withRegion('EUR').build(),
        'eurRegionId',
        '529',
        { journeyId: null }
      )
    )
    vi.mocked(resolveShareLanguageJourney).mockResolvedValue(journey as never)
    prismaMock.campaignRegionLanguage.findUniqueOrThrow.mockResolvedValue({
      journeyId: journey.id,
      qrCode: { toJourneyId: journey.id }
    } as never)
    prismaMock.campaignRegionLanguage.update.mockResolvedValue({
      id: 'eurRegionId-529',
      journeyId: journey.id,
      journey
    } as never)
  })

  it.each([null, 'previous-journey', 'journey-b'])(
    'rejects a reassigned URL before any write, even when the current row links %s',
    async (currentJourneyId) => {
      prismaMock.campaignRegionLanguage.findUniqueOrThrow.mockResolvedValue({
        journeyId: currentJourneyId,
        qrCode: { toJourneyId: 'journey-b' }
      } as never)
      vi.mocked(resolveShareLanguageJourney).mockResolvedValue({
        ...journey,
        id: 'journey-b',
        title: 'Old Journey B title'
      } as never)
      prismaMock.campaignRegionLanguage.update.mockResolvedValue({
        id: 'eurRegionId-529',
        journeyId: 'journey-b',
        journey: { ...journey, id: 'journey-b', title: 'Old Journey B title' }
      } as never)
      await expect(
        update(
          {},
          null,
          {
            id: 'eurRegionId-529',
            expectedUrlJourneyId: journey.id,
            input: { url }
          },
          context
        )
      ).rejects.toMatchObject({
        extensions: { code: 'CONFLICT', field: 'url' }
      })
      expect(
        prismaMock.campaignRegionLanguage.findUniqueOrThrow
      ).not.toHaveBeenCalled()
      expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
    }
  )

  it('accepts the previewed Journey independently of the previously linked Journey and preserves the actual result', async () => {
    const result = await update(
      {},
      null,
      {
        id: 'eurRegionId-529',
        expectedUrlJourneyId: journey.id,
        input: { url }
      },
      context
    )
    expect(result).toMatchObject({ journeyId: journey.id, journey })
    expect(parseJourneyLink).toHaveBeenCalledWith(url)
    expect(resolveShareLanguageJourney).toHaveBeenCalledWith(
      { slug: 'previewed-slug' },
      'url',
      context.user
    )
    expect(prismaMock.campaignRegionLanguage.update).toHaveBeenCalledTimes(1)
  })

  it('preserves the Journey access refusal before checking the expected URL target', async () => {
    const denied = new Error(
      'You can only link a journey whose stats you can see'
    )
    vi.mocked(resolveShareLanguageJourney).mockRejectedValue(denied)
    await expect(
      update(
        {},
        null,
        {
          id: 'eurRegionId-529',
          expectedUrlJourneyId: journey.id,
          input: { url }
        },
        context
      )
    ).rejects.toBe(denied)
    expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
  })

  it('preserves legacy URL callers without an expected target', async () => {
    await expect(
      update(
        {},
        null,
        {
          id: 'eurRegionId-529',
          input: { url }
        },
        context
      )
    ).resolves.toMatchObject({ journeyId: journey.id, journey })
  })
})

import { campaignFactory } from '../../../../test/campaignFactory'
import { campaignRegionLanguageWithAcl } from '../../../../test/campaignRegionFactory'
import { fakeCampaignWrite } from '../../../../test/campaignWrite'
import { prismaMock } from '../../../../test/prismaMock'
import type { AuthenticatedContext } from '../../authScopes'
import { builder } from '../../builder'
import { resolveJourneyId } from '../journeyLink'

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
vi.mock('../journeyLink', () => ({ resolveJourneyId: vi.fn() }))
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
  expectedJourneyId?: string
  input?: { title: string; description: string; snapshotEdited: boolean }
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

  it('rejects a refresh from a stale tab before reading the newly linked Journey', async () => {
    vi.mocked(authorizeRegionLanguageUpdate).mockResolvedValue(
      campaignRegionLanguageWithAcl(
        campaignFactory().withRegion('EUR').build(),
        'eurRegionId',
        '529',
        { journeyId: 'journey-b' }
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
      extensions: { code: 'CONFLICT', field: 'journeyId' }
    })
    expect(resolveJourneyId).not.toHaveBeenCalled()
    expect(prismaMock.campaignRegionLanguage.update).not.toHaveBeenCalled()
  })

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

    it('preserves legacy callers that omit the expected Journey', async () => {
      await expect(
        mutate({}, null, { id: 'eurRegionId-529', ...extra }, context)
      ).resolves.toMatchObject({ journeyId: journey.id })
    })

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

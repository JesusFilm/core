import { ApolloLink } from '@apollo/client'
import { MockLink } from '@apollo/client/testing'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { ReactElement, useState } from 'react'

import {
  GetCampaign_campaign as Campaign,
  GetCampaign_campaign_regions_languages as CampaignRegionLanguage
} from '../../../../../__generated__/GetCampaign'
import {
  CampaignPageKind,
  JourneyStatus
} from '../../../../../__generated__/globalTypes'
import { MutationActivityLink } from '../../../../libs/apolloClient/MutationActivityLink/MutationActivityLink'
import { CAMPAIGN_REGION_LANGUAGE_UPDATE } from '../../../../libs/useCampaignRegionLanguageUpdateMutation'
import {
  CampaignEditorState,
  useCampaignEditor
} from '../../CampaignEditorProvider'
import { campaignWithRegions, eurEnglish, eurFrench } from '../../data'
import {
  CommandProbe,
  QueriedEditor,
  SelectionProbe,
  SpyMock,
  UndoRedo,
  getCampaignMockFor
} from '../../testing'
import { messageOf } from '../messageOf'

import { useCampaignRegionLanguageLinkCommand } from './useCampaignRegionLanguageLinkCommand'

const FRENCH_URL = 'https://admin.nextstep.is/journeys/frJourneyId'
const REFUSED_URL = 'https://your.nextstep.is/noel-europe'

const frJourney = {
  __typename: 'Journey' as const,
  id: 'frJourneyId',
  slug: 'noel-europe',
  status: JourneyStatus.published,
  title: 'Campagne en Europe',
  description: null
}

/** Europe's English Share Language after the author retitled its snapshot by hand. */
const editedEnglish: CampaignRegionLanguage = {
  ...eurEnglish,
  title: 'My Outreach title',
  snapshotEdited: true
}

const editedCampaign: Campaign = {
  ...campaignWithRegions,
  regions: campaignWithRegions.regions.map((region) =>
    region.id === 'eurRegionId'
      ? { ...region, languages: [editedEnglish, eurFrench] }
      : region
  )
}

function updateMock(
  id: string,
  input: Record<string, unknown>,
  row: CampaignRegionLanguage,
  expectedJourneyId?: string
): SpyMock {
  return {
    request: {
      query: CAMPAIGN_REGION_LANGUAGE_UPDATE,
      variables: {
        id,
        input,
        ...(typeof input.url === 'string'
          ? { expectedUrlJourneyId: frJourney.id }
          : {}),
        ...(expectedJourneyId != null ? { expectedJourneyId } : {})
      }
    },
    result: vi.fn(() => ({ data: { campaignRegionLanguageUpdate: row } }))
  }
}

function refusedMock(id: string, input: Record<string, unknown>): SpyMock {
  return {
    request: {
      query: CAMPAIGN_REGION_LANGUAGE_UPDATE,
      variables: {
        id,
        input,
        ...(typeof input.url === 'string'
          ? { expectedUrlJourneyId: frJourney.id }
          : {})
      }
    },
    result: vi.fn(() => ({
      errors: [
        new GraphQLError('Journey not found or not published', {
          extensions: { code: 'BAD_USER_INPUT', field: 'url' }
        })
      ]
    }))
  }
}

/** French once linked: the journey, its snapshot text and a freshly minted Campaign QR Code. */
const linkedFrench: CampaignRegionLanguage = {
  ...eurFrench,
  journeyId: 'frJourneyId',
  journeyUrl: 'https://your.nextstep.is/noel-europe',
  title: 'Campagne en Europe',
  description: null,
  snapshotEdited: false,
  qrCodeId: 'frQrCodeId',
  journey: frJourney,
  qrCode: {
    __typename: 'QrCode',
    id: 'frQrCodeId',
    shortLink: {
      __typename: 'ShortLink',
      id: 'frShortLinkId',
      pathname: 'eur-fr',
      domain: { __typename: 'ShortLinkDomain', hostname: 'short.nextstep.is' }
    }
  }
}

/** French unlinked again, keeping the Campaign QR Code the link minted. */
const unlinkedFrench: CampaignRegionLanguage = {
  ...linkedFrench,
  journeyId: null,
  journeyUrl: null,
  title: null,
  description: null,
  journey: null
}

/** English swapped to the French journey: the snapshot is reset to that journey's text. */
const swappedEnglish: CampaignRegionLanguage = {
  ...eurEnglish,
  journeyId: 'frJourneyId',
  journeyUrl: 'https://your.nextstep.is/noel-europe',
  title: 'Campagne en Europe',
  description: null,
  snapshotEdited: false,
  journey: frJourney
}

/** One paste field per Share Language: pasting a link calls `link`. */
function Harness(): ReactElement {
  const { campaign: current } = useCampaignEditor()
  const { link } = useCampaignRegionLanguageLinkCommand()
  const [error, setError] = useState<string>()
  const languages =
    current.regions.find((region) => region.id === 'eurRegionId')?.languages ??
    []
  const french = languages.find((language) => language.id === eurFrench.id)
  const english = languages.find((language) => language.id === eurEnglish.id)

  function paste(regionLanguage: CampaignRegionLanguage, url: string): void {
    setError(undefined)
    link(regionLanguage, url, frJourney).catch((linkError: unknown) =>
      setError(messageOf(linkError))
    )
  }

  return (
    <>
      {french != null && (
        <>
          <button onClick={() => paste(french, FRENCH_URL)}>Link French</button>
          <button onClick={() => paste(french, REFUSED_URL)}>
            Link French to an unpublished journey
          </button>
          <span data-testid="French">
            {[french.journeyId ?? '', french.qrCodeId ?? ''].join('|')}
          </span>
        </>
      )}
      {english != null && (
        <>
          <button onClick={() => paste(english, FRENCH_URL)}>
            Swap English
          </button>
          <span data-testid="English">
            {[
              english.journeyId ?? '',
              english.title ?? '',
              String(english.snapshotEdited)
            ].join('|')}
          </span>
        </>
      )}
      {error != null && <span data-testid="PasteError">{error}</span>}
    </>
  )
}

function renderHarness(
  mocks: SpyMock[],
  campaignProp: Campaign = campaignWithRegions,
  initialState?: Partial<CampaignEditorState>
): ReturnType<typeof render> {
  return render(
    <QueriedEditor
      campaign={campaignProp}
      mocks={mocks}
      initialState={initialState}
    >
      <UndoRedo />
      <CommandProbe />
      <SelectionProbe />
      <FocusControl />
      <Harness />
    </QueriedEditor>
  )
}

function FocusControl(): ReactElement {
  const { state, dispatch } = useCampaignEditor()
  return (
    <>
      <Typography data-testid="PreviewLanguage">
        {state.previewLanguageId}
      </Typography>
      <Button
        onClick={() => {
          dispatch({
            type: 'SetEditorFocusAction',
            pageKind: CampaignPageKind.landing
          })
          dispatch({
            type: 'SetPreviewLanguageAction',
            previewLanguageId: '529'
          })
        }}
      >
        Open landing page
      </Button>
    </>
  )
}

describe('useCampaignRegionLanguageLinkCommand', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['Link French', 'Swap English'])(
    'tracks the resolved Journey while %s is pending and settles its actual response',
    async (action) => {
      const row = action === 'Link French' ? linkedFrench : swappedEnglish
      const update = updateMock(row.id, { url: FRENCH_URL }, row)
      update.delay = 150
      const activity = new MutationActivityLink()
      const read = activity.beginRead()
      const link = ApolloLink.from([
        activity,
        new MockLink([getCampaignMockFor(campaignWithRegions), update])
      ])
      render(
        <QueriedEditor campaign={campaignWithRegions} link={link}>
          <CommandProbe />
          <Harness />
        </QueriedEditor>
      )
      fireEvent.click(await screen.findByRole('button', { name: action }))
      await waitFor(() =>
        expect(activity.snapshot(new Set([frJourney.id])).pending).toBe(1)
      )
      expect(activity.snapshot(new Set(['unrelated-journey'])).pending).toBe(0)
      expect(update.result).not.toHaveBeenCalled()
      await waitFor(() =>
        expect(screen.getByTestId('CommandCount')).toHaveTextContent('1')
      )
      expect(activity.snapshot(new Set([frJourney.id]))).toMatchObject({
        pending: 0,
        settled: 1
      })
      expect(
        screen.getByTestId(action === 'Link French' ? 'French' : 'English')
      ).toHaveTextContent(frJourney.id)
      read.release()
    }
  )

  it.each(['Link French', 'Swap English'])(
    'rejects a changed URL during %s without adding a command or changing the row',
    async (action) => {
      const row = action === 'Link French' ? eurFrench : eurEnglish
      const refused = {
        ...updateMock(row.id, { url: FRENCH_URL }, row),
        result: vi.fn(() => ({
          errors: [
            new GraphQLError(
              'This journey link changed; refresh and try again',
              { extensions: { code: 'CONFLICT', field: 'url' } }
            )
          ]
        }))
      }
      renderHarness([refused])
      const rowId = action === 'Link French' ? 'French' : 'English'
      const before = (await screen.findByTestId(rowId)).textContent
      fireEvent.click(screen.getByRole('button', { name: action }))
      expect(await screen.findByTestId('PasteError')).toHaveTextContent(
        'This journey link changed; refresh and try again'
      )
      expect(refused.result).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('CommandCount')).toHaveTextContent('0')
      expect(screen.getByTestId(rowId).textContent).toBe(before)
    }
  )

  it('tracks the previous Journey during snapshot-text restoration after swap undo', async () => {
    const swap = updateMock(eurEnglish.id, { url: FRENCH_URL }, swappedEnglish)
    const restoreJourney = updateMock(
      eurEnglish.id,
      { journeyId: eurEnglish.journeyId },
      eurEnglish
    )
    const restoreText = updateMock(
      eurEnglish.id,
      {
        title: editedEnglish.title,
        description: editedEnglish.description,
        snapshotEdited: true
      },
      editedEnglish,
      eurEnglish.journey!.id
    )
    restoreText.delay = 200
    const activity = new MutationActivityLink()
    const read = activity.beginRead()
    const link = ApolloLink.from([
      activity,
      new MockLink([
        getCampaignMockFor(editedCampaign),
        swap,
        restoreJourney,
        restoreText
      ])
    ])
    render(
      <QueriedEditor campaign={editedCampaign} link={link}>
        <UndoRedo />
        <CommandProbe />
        <Harness />
      </QueriedEditor>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Swap English' }))
    await waitFor(() =>
      expect(screen.getByTestId('CommandCount')).toHaveTextContent('1')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(restoreJourney.result).toHaveBeenCalledTimes(1))
    const journeyIds = new Set([eurEnglish.journey!.id])
    await waitFor(() => expect(activity.snapshot(journeyIds).pending).toBe(1))
    expect(restoreText.result).not.toHaveBeenCalled()
    expect(activity.snapshot(new Set([frJourney.id])).pending).toBe(0)
    expect(activity.snapshot(new Set(['unrelated-journey'])).pending).toBe(0)
    await waitFor(() => expect(restoreText.result).toHaveBeenCalledTimes(1))
    expect(activity.snapshot(journeyIds)).toMatchObject({
      pending: 0,
      settled: 3
    })
    expect(screen.getByTestId('English')).toHaveTextContent(
      'eurJourneyId|My Outreach title|true'
    )
    read.release()
  })

  it('restores the originating focus for undo and redo after navigating during a delayed swap', async () => {
    const swap = updateMock(eurEnglish.id, { url: FRENCH_URL }, swappedEnglish)
    swap.delay = 150
    const undo = updateMock(
      eurEnglish.id,
      { journeyId: 'eurJourneyId' },
      eurEnglish
    )
    const redo = updateMock(
      eurEnglish.id,
      { journeyId: 'frJourneyId' },
      swappedEnglish
    )
    const selectedBlockId = campaignWithRegions.blocks.find(
      (block) => block.__typename === 'CampaignRegionShareBlock'
    )?.id
    expect(selectedBlockId).toBeDefined()
    renderHarness([swap, undo, redo], campaignWithRegions, {
      pageKind: CampaignPageKind.regionTemplate,
      regionId: 'eurRegionId',
      selectedBlockId,
      selectedRegionId: 'eurRegionId',
      previewLanguageId: '496'
    })
    await screen.findByTestId('English')

    fireEvent.click(screen.getByRole('button', { name: 'Swap English' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open landing page' }))
    expect(swap.result).not.toHaveBeenCalled()
    expect(screen.getByTestId('PageKind')).toHaveTextContent(
      CampaignPageKind.landing
    )
    await waitFor(() =>
      expect(screen.getByTestId('CommandCount')).toHaveTextContent('1')
    )
    expect(screen.getByTestId('PageKind')).toHaveTextContent(
      CampaignPageKind.landing
    )

    for (const [action, mutation] of [
      ['Undo', undo],
      ['Redo', redo]
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: action }))
      await waitFor(() => expect(mutation.result).toHaveBeenCalledTimes(1))
      expect(screen.getByTestId('PageKind')).toHaveTextContent(
        CampaignPageKind.regionTemplate
      )
      expect(screen.getByTestId('RegionId')).toHaveTextContent('eurRegionId')
      expect(screen.getByTestId('SelectedBlockId')).toHaveTextContent(
        selectedBlockId!
      )
      expect(screen.getByTestId('SelectedRegionId')).toHaveTextContent(
        'eurRegionId'
      )
      expect(screen.getByTestId('PreviewLanguage')).toHaveTextContent('496')
      fireEvent.click(screen.getByRole('button', { name: 'Open landing page' }))
    }
  })

  it('links a Share Language as one Command; undo unlinks it and redo links the same journey by id', async () => {
    const linkMock = updateMock(eurFrench.id, { url: FRENCH_URL }, linkedFrench)
    const unlinkMock = updateMock(
      eurFrench.id,
      { journeyId: null },
      unlinkedFrench
    )
    const relinkMock = updateMock(
      eurFrench.id,
      { journeyId: 'frJourneyId' },
      linkedFrench
    )
    renderHarness([linkMock, unlinkMock, relinkMock])
    expect(await screen.findByTestId('French')).toHaveTextContent(/^\|$/)

    fireEvent.click(screen.getByRole('button', { name: 'Link French' }))

    await waitFor(() =>
      expect(screen.getByTestId('CommandCount')).toHaveTextContent('1')
    )
    expect(linkMock.result).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('French')).toHaveTextContent(
      'frJourneyId|frQrCodeId'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(unlinkMock.result).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.getByTestId('French')).toHaveTextContent(/^\|frQrCodeId$/)
    )

    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))

    await waitFor(() => expect(relinkMock.result).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.getByTestId('French')).toHaveTextContent(
        'frJourneyId|frQrCodeId'
      )
    )
    expect(linkMock.result).toHaveBeenCalledTimes(1)
  })

  it('undoes a swap by writing the previous journey back by id and re-applying the snapshot text the author had edited', async () => {
    const swapMock = updateMock(
      eurEnglish.id,
      { url: FRENCH_URL },
      swappedEnglish
    )
    const swapBackMock = {
      ...updateMock(eurEnglish.id, { journeyId: 'eurJourneyId' }, eurEnglish),
      delay: 50
    }
    const restoreSnapshotMock = updateMock(
      eurEnglish.id,
      {
        title: 'My Outreach title',
        description: 'A journey for Europe.',
        snapshotEdited: true
      },
      editedEnglish,
      eurEnglish.journey!.id
    )
    renderHarness([swapMock, swapBackMock, restoreSnapshotMock], editedCampaign)
    expect(await screen.findByTestId('English')).toHaveTextContent(
      'eurJourneyId|My Outreach title|true'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Swap English' }))

    await waitFor(() =>
      expect(screen.getByTestId('English')).toHaveTextContent(
        'frJourneyId|Campagne en Europe|false'
      )
    )
    expect(screen.getByTestId('CommandCount')).toHaveTextContent('1')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(restoreSnapshotMock.result).toHaveBeenCalled())
    expect(swapBackMock.result).toHaveBeenCalled()
    expect(swapBackMock.result.mock.invocationCallOrder[0]).toBeLessThan(
      restoreSnapshotMock.result.mock.invocationCallOrder[0]
    )
    await waitFor(() =>
      expect(screen.getByTestId('English')).toHaveTextContent(
        'eurJourneyId|My Outreach title|true'
      )
    )
  })

  it('rejects the promise link returns when the API refuses the link, and adds nothing to undo', async () => {
    const refused = refusedMock(eurFrench.id, { url: REFUSED_URL })
    renderHarness([refused])
    await screen.findByTestId('French')

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Link French to an unpublished journey'
      })
    )

    expect(await screen.findByTestId('PasteError')).toHaveTextContent(
      'Journey not found or not published'
    )
    expect(refused.result).toHaveBeenCalled()
    expect(screen.getByTestId('CommandCount')).toHaveTextContent('0')
    expect(screen.getByTestId('French')).toHaveTextContent(/^\|$/)
  })

  it('shows the API’s message in the snackbar when an undo is refused', async () => {
    const linkMock = updateMock(eurFrench.id, { url: FRENCH_URL }, linkedFrench)
    const refusedUnlink = {
      ...refusedMock(eurFrench.id, { journeyId: null }),
      result: vi.fn(() => ({
        errors: [
          new GraphQLError('You do not have permission to edit this campaign', {
            extensions: { code: 'FORBIDDEN' }
          })
        ]
      }))
    }
    renderHarness([linkMock, refusedUnlink])
    await screen.findByTestId('French')

    fireEvent.click(screen.getByRole('button', { name: 'Link French' }))
    await waitFor(() =>
      expect(screen.getByTestId('CommandCount')).toHaveTextContent('1')
    )

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(
      await screen.findByText(
        'You do not have permission to edit this campaign'
      )
    ).toBeInTheDocument()
    expect(refusedUnlink.result).toHaveBeenCalled()
    expect(screen.queryByTestId('PasteError')).not.toBeInTheDocument()
  })
})

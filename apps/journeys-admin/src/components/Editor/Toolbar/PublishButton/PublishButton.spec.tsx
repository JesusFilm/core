import { ApolloClient, ApolloLink } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import { MockedProvider } from '@apollo/client/testing/react'
import Typography from '@mui/material/Typography'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { SnackbarProvider } from 'notistack'
import { ReactElement, ReactNode } from 'react'
import { Observable, Observer, of } from 'rxjs'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { journey as fixture } from '@core/journeys/ui/JourneyProvider/JourneyProvider.mock'

import { GetAdminJourney } from '../../../../../__generated__/GetAdminJourney'
import { JourneyStatus } from '../../../../../__generated__/globalTypes'
import { PublishDraftJourney } from '../../../../../__generated__/PublishDraftJourney'
import {
  beginMutationActivityRead,
  getMutationActivity
} from '../../../../libs/apolloClient'
import { getEditorSnapshotLink } from '../../../../libs/apolloClient/apolloClient'
import { cache as createCache } from '../../../../libs/apolloClient/cache'
import { EditorSnapshotLink } from '../../../../libs/apolloClient/EditorSnapshotLink'
import { MutationActivityLink } from '../../../../libs/apolloClient/MutationActivityLink/MutationActivityLink'
import { ADMIN_JOURNEY_AI_EDITING } from '../../../../libs/useAdminJourneyAiEditingQuery'
import {
  GET_ADMIN_JOURNEY,
  JourneyUpdateNotice,
  useAdminJourneyQuery
} from '../../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'
import { ThemeProvider } from '../../../ThemeProvider'

import {
  GET_JOURNEY_PUBLISH_PERMISSION,
  PUBLISH_DRAFT_JOURNEY,
  PublishButton
} from './PublishButton'

vi.mock('../../../../libs/apolloClient', () => ({
  beginMutationActivityRead: vi.fn(() => ({ release: () => undefined })),
  getMutationActivity: vi.fn(() => ({ pending: 0, revision: 0, settled: 0 }))
}))
vi.mock('../../../../libs/apolloClient/apolloClient', () => ({
  getEditorSnapshotLink: vi.fn()
}))

function RefreshingPublishButton(): ReactElement {
  const { data } = useAdminJourneyQuery(fixture.id, 'editor')
  return (
    <JourneyProvider value={{ journey: data?.journey }}>
      <Typography>{data?.journey.title}</Typography>
      <Typography data-testid="journey-status">
        {data?.journey.status}
      </Typography>
      <Typography data-testid="journey-content">
        {
          data?.journey.blocks?.find(
            (block) => block.__typename === 'TypographyBlock'
          )?.content
        }
      </Typography>
      <PublishButton />
    </JourneyProvider>
  )
}

describe('Publish across snapshot replacement', () => {
  afterEach(() => {
    vi.mocked(beginMutationActivityRead).mockReturnValue({
      release: () => undefined
    })
    vi.mocked(getMutationActivity).mockReturnValue({
      pending: 0,
      revision: 0,
      settled: 0
    })
  })

  it.each([
    { outcome: 'success', replace: true },
    { outcome: 'denied', replace: true },
    { outcome: 'empty', replace: true },
    { outcome: 'network error', replace: true },
    { outcome: 'success', replace: false }
  ])(
    'reports the real $outcome and retains current content with replacement=$replace',
    async ({ outcome, replace }) => {
      const cache = createCache()
      const draft = {
        ...fixture,
        blocks: [
          {
            __typename: 'TypographyBlock' as const,
            id: 'heading',
            parentBlockId: null,
            parentOrder: 0,
            content: 'Original content',
            variant: null,
            color: null,
            align: null,
            settings: {
              __typename: 'TypographyBlockSettings' as const,
              color: null
            }
          }
        ]
      }
      cache.writeQuery({
        query: GET_ADMIN_JOURNEY,
        variables: { id: fixture.id },
        data: { journey: draft }
      })
      const snapshots = new EditorSnapshotLink()
      const activity = new MutationActivityLink()
      vi.mocked(getMutationActivity).mockImplementation(() =>
        activity.snapshot()
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      let publishObserver: Observer<ApolloLink.Result> | undefined
      let refreshObserver: Observer<ApolloLink.Result> | undefined
      let holdRefresh = false
      let noticeObserver: Observer<ApolloLink.Result> | undefined
      let notice: JourneyUpdateNotice = {
        revision: '0',
        currentRevision: '0',
        focusStepId: null,
        agentActive: false
      }
      let serverJourney = draft
      const publishDisposed = vi.fn()
      const publishRequested = vi.fn()
      const client = new ApolloClient({
        cache,
        link: ApolloLink.from([
          snapshots,
          activity,
          new ApolloLink((operation) => {
            switch (operation.operationName) {
              case 'GetJourneyPublishPermission':
                return of({ data: { journeyPublishPermission: true } })
              case 'PublishDraftJourney':
                publishRequested()
                return new Observable((observer) => {
                  publishObserver = observer
                  return publishDisposed
                })
              case 'AdminJourneyUpdateSubscription':
                return new Observable((observer) => {
                  noticeObserver = observer
                })
              case 'AdminJourneyUpdate':
                return of({ data: { adminJourneyUpdate: notice } })
              case 'GetAdminJourney':
                if (holdRefresh)
                  return new Observable((observer) => {
                    refreshObserver = observer
                  })
                return of({ data: { journey: serverJourney } })
              case 'GetStepBlocksWithPosition':
                return of({ data: { blocks: [] } })
              default:
                throw new Error(
                  `Unexpected operation ${operation.operationName}`
                )
            }
          })
        ])
      })
      render(
        <ApolloProvider client={client}>
          <SnackbarProvider>
            <ThemeProvider>
              <RefreshingPublishButton />
            </ThemeProvider>
          </SnackbarProvider>
        </ApolloProvider>
      )
      fireEvent.click(await screen.findByRole('button', { name: /^Publish$/ }))
      await waitFor(() => expect(publishObserver).toBeDefined())
      if (replace) {
        serverJourney = {
          ...draft,
          title: 'Latest agent title',
          blocks: [{ ...draft.blocks[0], content: 'Latest agent content' }]
        }
        notice = { ...notice, revision: '2', currentRevision: '2' }
        act(() =>
          noticeObserver?.next({ data: { adminJourneyUpdate: notice } })
        )
        await screen.findByText('Latest agent title')
      }
      expect(screen.queryByText('Journey published')).not.toBeInTheDocument()
      expect(
        screen.queryByText(
          'Unable to publish. Check your current access and try again.'
        )
      ).not.toBeInTheDocument()
      expect(publishDisposed).not.toHaveBeenCalled()
      const status =
        outcome === 'success' ? JourneyStatus.published : JourneyStatus.draft
      serverJourney = {
        ...serverJourney,
        status,
        title: 'Latest server title',
        blocks: [{ ...draft.blocks[0], content: 'Latest server content' }]
      }
      notice = { ...notice, currentRevision: '3' }
      holdRefresh = true
      await act(async () => {
        if (outcome === 'network error') {
          publishObserver?.error(new Error('offline'))
          return
        }
        if (outcome === 'denied')
          publishObserver?.next({
            data: { journeyPublish: null },
            errors: [new GraphQLError('current Manage permission removed')]
          })
        else
          publishObserver?.next({
            data: {
              journeyPublish: outcome === 'empty' ? null : { ...draft, status }
            }
          })
        publishObserver?.complete()
      })
      const errorMessage =
        'Unable to publish. Check your current access and try again.'
      await screen.findByText(
        outcome === 'success' ? 'Journey published' : errorMessage
      )
      expect(
        screen.queryByText(
          outcome === 'success' ? errorMessage : 'Journey published'
        )
      ).not.toBeInTheDocument()
      await waitFor(() => expect(refreshObserver).toBeDefined())
      const publishButton = screen.getByRole('button', { name: /^Publish$/ })
      if (outcome === 'success') {
        expect(publishButton).toBeDisabled()
        fireEvent.click(publishButton)
        expect(publishRequested).toHaveBeenCalledOnce()
      } else {
        expect(publishButton).toBeEnabled()
      }
      act(() => {
        refreshObserver?.next({ data: { journey: serverJourney } })
        refreshObserver?.complete()
      })
      await screen.findByText('Latest server title')
      await waitFor(() =>
        expect(screen.getByTestId('journey-status')).toHaveTextContent(status)
      )
      expect(screen.getByTestId('journey-content')).toHaveTextContent(
        'Latest server content'
      )
      if (outcome === 'success')
        expect(
          screen.queryByRole('button', { name: /^Publish$/ })
        ).not.toBeInTheDocument()
      else
        expect(screen.getByRole('button', { name: /^Publish$/ })).toBeEnabled()
    }
  )
})

describe.each(['initial', 'Admin-only'] as const)(
  'Publish permission during %s snapshot refresh',
  (refresh) => {
    it.each([true, false])(
      'uses the delayed permission reply of %s',
      async (allowed) => {
        const cache = createCache()
        const journey = { ...fixture, blocks: [] }
        cache.writeQuery({
          query: GET_ADMIN_JOURNEY,
          variables: { id: fixture.id },
          data: { journey }
        })
        const snapshots = new EditorSnapshotLink()
        vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
        let permissionObserver: Observer<ApolloLink.Result> | undefined
        let noticeObserver: Observer<ApolloLink.Result> | undefined
        let notice: JourneyUpdateNotice = {
          revision: '2',
          currentRevision: '2',
          focusStepId: null,
          agentActive: false
        }
        let title = 'Initial snapshot'
        const permissionDisposed = vi.fn()
        const transport = vi.fn((operation: ApolloLink.Operation) => {
          switch (operation.operationName) {
            case 'GetJourneyPublishPermission':
              return new Observable<ApolloLink.Result>((observer) => {
                permissionObserver = observer
                return permissionDisposed
              })
            case 'AdminJourneyUpdateSubscription':
              return new Observable<ApolloLink.Result>((observer) => {
                noticeObserver = observer
              })
            case 'AdminJourneyUpdate':
              return of({ data: { adminJourneyUpdate: notice } })
            case 'GetAdminJourney':
              return of({ data: { journey: { ...journey, title } } })
            case 'GetStepBlocksWithPosition':
              return of({ data: { blocks: [] } })
            default:
              throw new Error(`Unexpected operation ${operation.operationName}`)
          }
        })
        const client = new ApolloClient({
          cache,
          link: ApolloLink.from([snapshots, new ApolloLink(transport)])
        })
        render(
          <ApolloProvider client={client}>
            <RefreshingPublishButton />
          </ApolloProvider>
        )
        await waitFor(() => {
          expect(permissionObserver).toBeDefined()
          expect(noticeObserver).toBeDefined()
        })
        act(() =>
          noticeObserver?.next({ data: { adminJourneyUpdate: notice } })
        )
        await screen.findByText('Initial snapshot')
        if (refresh === 'Admin-only') {
          notice = { ...notice, currentRevision: '3' }
          title = 'Admin snapshot'
          act(() =>
            noticeObserver?.next({ data: { adminJourneyUpdate: notice } })
          )
          await screen.findByText('Admin snapshot')
        }
        expect(permissionDisposed).not.toHaveBeenCalled()
        expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull()
        await act(async () => {
          permissionObserver?.next({
            data: { journeyPublishPermission: allowed }
          })
          permissionObserver?.complete()
        })
        if (allowed)
          expect(screen.getByRole('button', { name: 'Publish' })).toBeVisible()
        else
          expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull()
        expect(
          transport.mock.calls.filter(
            ([operation]) =>
              operation.operationName === 'GetJourneyPublishPermission'
          )
        ).toHaveLength(1)
        expect(
          cache.readQuery({
            query: GET_JOURNEY_PUBLISH_PERMISSION,
            variables: { id: fixture.id }
          })
        ).toBeNull()
      }
    )
  }
)

describe('ordinary human Publish', () => {
  it('publishes with current Manage permission without caching its mutation fragment', async () => {
    const cache = createCache()
    const draft = { ...fixture, blocks: [] }
    cache.writeQuery({
      query: GET_ADMIN_JOURNEY,
      variables: { id: fixture.id },
      data: { journey: draft }
    })
    cache.writeQuery({
      query: ADMIN_JOURNEY_AI_EDITING,
      variables: { id: fixture.id },
      data: {
        adminJourney: {
          ...draft,
          aiEditingEnabled: true
        }
      }
    })
    const published = vi.fn((): { data: PublishDraftJourney } => ({
      data: {
        journeyPublish: {
          ...draft,
          title: 'Published journey',
          status: JourneyStatus.published,
          publishedAt: '2026-11-20T00:00:00Z'
        }
      }
    }))
    const renderButton = (journey = fixture): ReactElement => (
      <JourneyProvider value={{ journey }}>
        <PublishButton />
      </JourneyProvider>
    )
    const { rerender } = render(renderButton(), {
      wrapper: ({ children }: { children: ReactNode }): ReactElement => (
        <MockedProvider
          cache={cache}
          mocks={[
            {
              request: {
                query: GET_JOURNEY_PUBLISH_PERMISSION,
                variables: { id: fixture.id }
              },
              maxUsageCount: 3,
              result: { data: { journeyPublishPermission: true } }
            },
            {
              request: {
                query: GET_JOURNEY_PUBLISH_PERMISSION,
                variables: { id: 'another-journey' }
              },
              result: { data: { journeyPublishPermission: true } }
            },
            {
              request: {
                query: PUBLISH_DRAFT_JOURNEY,
                variables: { id: fixture.id }
              },
              result: published
            }
          ]}
        >
          <SnackbarProvider>
            <ThemeProvider>{children}</ThemeProvider>
          </SnackbarProvider>
        </MockedProvider>
      )
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Publish$/ }))
    await screen.findByText('Journey published')
    expect(published).toHaveBeenCalledOnce()
    expect(
      cache.readQuery<GetAdminJourney>({
        query: GET_ADMIN_JOURNEY,
        variables: { id: fixture.id }
      })?.journey
    ).toEqual(draft)
    expect(
      cache.readQuery({
        query: ADMIN_JOURNEY_AI_EDITING,
        variables: { id: fixture.id }
      })?.adminJourney?.aiEditingEnabled
    ).toBe(true)
    const publishButton = screen.getByRole('button', { name: /^Publish$/ })
    expect(publishButton).toBeDisabled()
    fireEvent.click(publishButton)
    expect(published).toHaveBeenCalledOnce()
    rerender(renderButton({ ...fixture, id: 'another-journey' }))
    expect(
      await screen.findByRole('button', { name: /^Publish$/ })
    ).toBeEnabled()
    rerender(renderButton())
    expect(
      await screen.findByRole('button', { name: /^Publish$/ })
    ).toBeDisabled()
    rerender(renderButton({ ...fixture, status: JourneyStatus.published }))
    expect(screen.queryByRole('button', { name: /^Publish$/ })).toBeNull()
    rerender(renderButton())
    expect(
      await screen.findByRole('button', { name: /^Publish$/ })
    ).toBeEnabled()
  })

  it('hides Publish from a journey-only Editor', async () => {
    const permission = vi.fn(() => ({
      data: { journeyPublishPermission: false }
    }))
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: GET_JOURNEY_PUBLISH_PERMISSION,
              variables: { id: fixture.id }
            },
            result: permission
          }
        ]}
      >
        <JourneyProvider value={{ journey: fixture }}>
          <PublishButton />
        </JourneyProvider>
      </MockedProvider>
    )
    await vi.waitFor(() => expect(permission).toHaveBeenCalledOnce())
    expect(
      screen.queryByRole('button', { name: 'Publish' })
    ).not.toBeInTheDocument()
  })

  it('reports current-rights rejection without a success notice', async () => {
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: GET_JOURNEY_PUBLISH_PERMISSION,
              variables: { id: fixture.id }
            },
            result: { data: { journeyPublishPermission: true } }
          },
          {
            request: {
              query: PUBLISH_DRAFT_JOURNEY,
              variables: { id: fixture.id }
            },
            result: {
              errors: [new GraphQLError('current Manage permission removed')]
            }
          }
        ]}
      >
        <SnackbarProvider>
          <JourneyProvider value={{ journey: fixture }}>
            <PublishButton />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    fireEvent.click(await screen.findByRole('button', { name: /^Publish$/ }))
    await screen.findByText(
      'Unable to publish. Check your current access and try again.'
    )
    expect(screen.queryByText('Journey published')).not.toBeInTheDocument()
  })
})

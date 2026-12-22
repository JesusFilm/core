import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen } from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { SnackbarProvider } from 'notistack'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { journey as fixture } from '@core/journeys/ui/JourneyProvider/JourneyProvider.mock'

import { GetAdminJourney } from '../../../../../__generated__/GetAdminJourney'
import { JourneyStatus } from '../../../../../__generated__/globalTypes'
import { PublishDraftJourney } from '../../../../../__generated__/PublishDraftJourney'
import { cache as createCache } from '../../../../libs/apolloClient/cache'
import { ADMIN_JOURNEY_AI_EDITING } from '../../../../libs/useAdminJourneyAiEditingQuery'
import { GET_ADMIN_JOURNEY } from '../../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'

import {
  GET_JOURNEY_PUBLISH_PERMISSION,
  PUBLISH_DRAFT_JOURNEY,
  PublishButton
} from './PublishButton'

describe('ordinary human Publish', () => {
  it('shows Publish only with current Manage permission and invokes the ordinary mutation', async () => {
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
    render(
      <MockedProvider
        cache={cache}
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
            result: published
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
    await screen.findByText('Journey published')
    expect(published).toHaveBeenCalledOnce()
    expect(
      cache.readQuery<GetAdminJourney>({
        query: GET_ADMIN_JOURNEY,
        variables: { id: fixture.id }
      })?.journey
    ).toEqual({
      ...draft,
      title: 'Published journey',
      status: JourneyStatus.published,
      publishedAt: '2026-11-20T00:00:00Z'
    })
    expect(
      cache.readQuery({
        query: ADMIN_JOURNEY_AI_EDITING,
        variables: { id: fixture.id }
      })?.adminJourney?.aiEditingEnabled
    ).toBe(true)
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

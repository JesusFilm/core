import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { formatISO } from 'date-fns'
import { SnackbarProvider } from 'notistack'
import { type MockedFunction } from 'vitest'

import { useRouteChangeState } from '@core/journeys/ui/useRouteChangeState'

import {
  GetTemplateFamilyStatsAggregate,
  GetTemplateFamilyStatsAggregateVariables
} from '../../../../__generated__/GetTemplateFamilyStatsAggregate'
import { IdType, JourneyStatus } from '../../../../__generated__/globalTypes'
import { GET_TEMPLATE_FAMILY_STATS_AGGREGATE } from '../../../libs/useTemplateFamilyStatsAggregateLazyQuery'
import { ThemeProvider } from '../../ThemeProvider'
import {
  customizableTemplateJourney,
  customizableWebsiteTemplateJourney,
  defaultJourney,
  fakeDate,
  journeyWithImage,
  publishedLocalTemplate,
  websiteJourney
} from '../journeyListData'

import { JourneyCard } from './JourneyCard'
import { JourneyCardVariant } from './journeyCardVariant'

// Load the real menu and dialog before timing interactions in the hover test.
import '../../Editor/Toolbar/JourneyDetails/JourneyDetailsDialog'
import './JourneyCardMenu/DefaultMenu'

vi.mock('@core/journeys/ui/useRouteChangeState', () => ({
  useRouteChangeState: vi.fn(() => false)
}))

const mockUseRouteChangeState = useRouteChangeState as MockedFunction<
  typeof useRouteChangeState
>

describe('JourneyCard', () => {
  it.each([JourneyStatus.draft, JourneyStatus.published])(
    'shows AI first and expands its accessible label on a %s card with all badges',
    (status) => {
      render(
        <SnackbarProvider>
          <MockedProvider>
            <ThemeProvider>
              <JourneyCard
                journey={{
                  ...defaultJourney,
                  status,
                  aiEditingEnabled: true,
                  customizable: true,
                  website: true
                }}
              />
            </ThemeProvider>
          </MockedProvider>
        </SnackbarProvider>
      )

      const badge = screen.getByLabelText('AI editing enabled')
      expect(badge).toHaveTextContent('AI')
      expect(Array.from(badge.parentElement!.children)).toEqual([
        badge,
        screen.getByTestId('JourneyCardQuickStartBadge'),
        screen.getByTestId('JourneyCardWebsiteBadge')
      ])
      expect(screen.getByText('editing enabled')).toHaveStyle({ opacity: 0 })
      fireEvent.mouseEnter(
        screen.getByTestId(`JourneyCard-${defaultJourney.id}`)
      )
      expect(screen.getByText('editing enabled')).toHaveStyle({ opacity: 1 })
      expect(badge).toHaveTextContent(/^AIediting enabled$/)
    }
  )

  it.each([
    { aiEditingEnabled: false, template: false },
    { aiEditingEnabled: null, template: false },
    { aiEditingEnabled: true, template: true }
  ])('hides AI for disabled, read-only and template cards: %j', (overrides) => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={{ ...defaultJourney, ...overrides }} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(
      screen.queryByLabelText('AI editing enabled')
    ).not.toBeInTheDocument()
  })

  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(fakeDate))
  })

  afterAll(() => {
    vi.useRealTimers()
  })

  it('should have correct link on title', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={defaultJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(
      screen.getByRole('link', {
        name: 'No Image Default Journey Heading English • 11 months ago'
      })
    ).toHaveAttribute('href', '/journeys/journey-id')
  })

  it('should disabled card when navigating', () => {
    mockUseRouteChangeState.mockReturnValue(true)

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={defaultJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const link = screen.getByRole('link', {
      name: 'No Image Default Journey Heading English • 11 months ago'
    })
    expect(link).toHaveClass('Mui-disabled')
  })

  it('should show Image element when primaryImageBlock.src exists', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={journeyWithImage} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(
      screen.getByRole('img', { name: 'Test Social Media Image' })
    ).toBeInTheDocument()
  })

  it('should not show Image element when primaryImageBlock.src is null. Instead, show a grayscale logo', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={defaultJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.queryByTestId('JourneyCardImage')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'No Image' })).toBeInTheDocument()
  })

  it('should show "New" chip for new journey card variant', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard
              journey={defaultJourney}
              variant={JourneyCardVariant.new}
            />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByTestId('new-journey-badge')).toBeInTheDocument()
    expect(screen.getByText('New')).toBeInTheDocument()
  })

  it('should show quick start badge when journey is template and customizable', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={customizableTemplateJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByTestId('JourneyCardQuickStartBadge')).toBeInTheDocument()
    expect(screen.getByText('Quick Start')).toBeInTheDocument()
    expect(
      screen.queryByTestId('JourneyCardWebsiteBadge')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Website')).not.toBeInTheDocument()
  })

  it('should show website badge when journey is website', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={websiteJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByTestId('JourneyCardWebsiteBadge')).toBeInTheDocument()
    expect(screen.getByText('Website')).toBeInTheDocument()
    expect(
      screen.queryByTestId('JourneyCardQuickStartBadge')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Quick Start')).not.toBeInTheDocument()
  })

  it('should show both badges when journey is template and customizable and website', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={customizableWebsiteTemplateJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByTestId('JourneyCardQuickStartBadge')).toBeInTheDocument()
    expect(screen.getByText('Quick Start')).toBeInTheDocument()
    expect(screen.getByTestId('JourneyCardWebsiteBadge')).toBeInTheDocument()
    expect(screen.getByText('Website')).toBeInTheDocument()
  })

  it('should not show badges when journey is not template and customizable and website', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={defaultJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(
      screen.queryByTestId('JourneyCardQuickStartBadge')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Quick Start')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('JourneyCardWebsiteBadge')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Website')).not.toBeInTheDocument()
  })

  it('should show journey analytics for default journey card', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={defaultJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByTestId('JourneyCardInfo')).toBeInTheDocument()
  })

  it('does not change hover state when dialog is open', async () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={defaultJourney} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const card = screen.getByTestId('JourneyCard-journey-id')
    const overlay = screen.getByTestId('JourneyCardOverlayBox')

    expect(overlay).toHaveStyle({ opacity: '0' })

    fireEvent.mouseEnter(card)
    expect(overlay).toHaveStyle({ opacity: '1' })

    fireEvent.mouseLeave(card)
    expect(overlay).toHaveStyle({ opacity: '0' })

    fireEvent.click(screen.getByTestId('JourneyCardMenuButton'))

    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Edit Details' })
    )
    expect(
      await screen.findByTestId('JourneyDetailsDialog')
    ).toBeInTheDocument()

    fireEvent.mouseLeave(card)
    fireEvent.mouseEnter(card)

    expect(overlay).toHaveStyle({ opacity: '0' })
  })

  // MARK: Remove this once Siyang Cao + Mike Alison implement updated journey analytics feature
  it('TEMP - should not show journey analytics for local template card', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyCard journey={publishedLocalTemplate} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.queryByTestId('JourneyCardInfo')).not.toBeInTheDocument()
  })

  it('should show template only section', async () => {
    const templateFamilyStatsAggregateMock: MockLink.MockedResponse<
      GetTemplateFamilyStatsAggregate,
      GetTemplateFamilyStatsAggregateVariables
    > = {
      request: {
        query: GET_TEMPLATE_FAMILY_STATS_AGGREGATE,
        variables: {
          id: publishedLocalTemplate.id,
          idType: IdType.databaseId,
          where: {
            period: 'custom',
            date: `2024-06-01,${formatISO(new Date(), {
              representation: 'date'
            })}`
          }
        }
      },
      result: {
        data: {
          templateFamilyStatsAggregate: {
            __typename: 'TemplateFamilyStatsAggregateResponse',
            childJourneysCount: 10,
            totalJourneysViews: 100,
            totalJourneysResponses: 50
          }
        }
      }
    }

    render(
      <SnackbarProvider>
        <MockedProvider mocks={[templateFamilyStatsAggregateMock]}>
          <ThemeProvider>
            <JourneyCard journey={publishedLocalTemplate} />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('Data1Icon')).toBeInTheDocument()
    })
  })
})

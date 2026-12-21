import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Slider from '@mui/material/Slider'
import useMediaQuery from '@mui/material/useMediaQuery'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { SnackbarProvider } from 'notistack'
import { ReactElement } from 'react'

import { EditorProvider, EditorState } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { GetJourney_journey as Journey } from '../../../../__generated__/GetJourney'
import { GetPlausibleJourneyFlowViewed } from '../../../../__generated__/GetPlausibleJourneyFlowViewed'
import { JourneyStatus } from '../../../../__generated__/globalTypes'
import {
  UpdatePlausibleJourneyFlowViewed,
  UpdatePlausibleJourneyFlowViewedVariables
} from '../../../../__generated__/UpdatePlausibleJourneyFlowViewed'
import { TestEditorState } from '../../../libs/TestEditorState'
import { ADMIN_JOURNEY_AI_EDITING } from '../../../libs/useAdminJourneyAiEditingQuery'
import {
  GET_ADMIN_JOURNEYS,
  useAdminJourneysQuery
} from '../../../libs/useAdminJourneysQuery/useAdminJourneysQuery'
import {
  JOURNEY_AI_EDITING,
  JOURNEY_AI_EDITING_SET
} from '../../JourneyAiEditing/JourneyAiEditing'
import { JourneyCard } from '../../JourneyList/JourneyCard'
import { defaultJourney as listJourney } from '../../JourneyList/journeyListData'

import {
  GET_PLAUSIBLE_JOURNEY_FLOW_VIEWED,
  UPDATE_PLAUSIBLE_JOURNEY_FLOW_VIEWED
} from './Toolbar'

import { Toolbar } from '.'

vi.mock('@mui/material/useMediaQuery', () => ({
  __esModule: true,
  default: vi.fn(() => true)
}))

function badgeQuery(enabled: boolean | null): MockLink.MockedResponse {
  return {
    request: {
      query: ADMIN_JOURNEY_AI_EDITING,
      variables: { id: 'journeyId' }
    },
    result: {
      data: {
        adminJourney: {
          __typename: 'Journey',
          id: 'journeyId',
          aiEditingEnabled: enabled
        }
      }
    }
  }
}

function JourneyListBadge(): ReactElement {
  const { data } = useAdminJourneysQuery()
  return (
    <>
      {data?.journeys.map((journey) => (
        <JourneyCard key={journey.id} journey={journey} />
      ))}
    </>
  )
}

describe('Toolbar', () => {
  const mockGetPlausibleJourneyFlowViewed: MockLink.MockedResponse<GetPlausibleJourneyFlowViewed> =
    {
      request: {
        query: GET_PLAUSIBLE_JOURNEY_FLOW_VIEWED
      },
      result: {
        data: {
          getJourneyProfile: {
            id: 'journeyProfileId',
            plausibleJourneyFlowViewed: true,
            __typename: 'JourneyProfile'
          }
        }
      }
    }

  const mockUpdatePlausibleJourneyFlowViewed: MockLink.MockedResponse<
    UpdatePlausibleJourneyFlowViewed,
    UpdatePlausibleJourneyFlowViewedVariables
  > = {
    request: {
      query: UPDATE_PLAUSIBLE_JOURNEY_FLOW_VIEWED,
      variables: { input: { plausibleJourneyFlowViewed: true } }
    },
    result: {
      data: {
        journeyProfileUpdate: {
          id: 'journeyProfileId',
          plausibleJourneyFlowViewed: true,
          __typename: 'JourneyProfile'
        }
      }
    }
  }

  const defaultJourney = {
    journey: {
      id: 'journeyId',
      title: 'My Awesome Journey Title',
      description: 'My Awesome Journey Description',
      primaryImageBlock: null,
      status: JourneyStatus.draft,
      language: {
        __typename: 'Language',
        id: '529',
        name: [
          {
            value: 'English',
            primary: true,
            __typename: 'LanguageName'
          }
        ]
      }
    } as unknown as Journey,
    renderMode: 'admin'
  }

  const noDescriptionJourney = {
    journey: {
      ...defaultJourney.journey,
      description: ''
    } as unknown as Journey,
    renderMode: 'admin'
  }

  const socialImageJourney = {
    journey: {
      title: 'My Awesome Journey Title',
      description: 'My Awesome Journey Description',
      primaryImageBlock: {
        id: 'image1.id',
        __typeame: 'ImageBlock',
        parentBlockId: null,
        parentOrder: 0,
        src: 'https://images.unsplash.com/photo-1508363778367-af363f107cbb?ixlib=rb-1.2.1&q=80&fm=jpg&crop=entropy&cs=tinysrgb&dl=chester-wade-hLP7lVm4KUE-unsplash.jpg&w=1920',
        alt: 'random image from unsplash',
        width: 1920,
        height: 1080,
        blurhash: 'L9AS}j^-0dVC4Tq[=~PATeXSV?aL'
      },
      status: JourneyStatus.draft,
      language: {
        __typename: 'Language',
        id: '529',
        name: [
          {
            value: 'English',
            primary: true,
            __typename: 'LanguageName'
          }
        ]
      },
      renderMode: 'admin'
    } as unknown as Journey,

    renderMode: 'admin'
  }

  beforeEach(() => {
    window.Beacon = vi.fn()
    vi.mocked(useMediaQuery).mockReturnValue(true)
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it.each([JourneyStatus.draft, JourneyStatus.published])(
    'opens Journey Details from the AI label on a %s title',
    async (status) => {
      render(
        toolbar(
          {
            ...defaultJourney,
            journey: {
              ...defaultJourney.journey,
              status,
              title: 'A long journey title '.repeat(15)
            }
          },
          [badgeQuery(true)]
        )
      )

      const badge = await screen.findByLabelText('AI editing enabled')
      expect(badge.closest('button')).toBe(
        screen.getByRole('button', { name: 'Click to edit' })
      )
      expect(badge).toHaveTextContent('AI')
      fireEvent.click(badge)
      await screen.findByTestId('JourneyDetailsDialog')
    }
  )

  it.each([false, null])(
    'hides the editor badge for a disabled or read-only journey: %s',
    async (enabled) => {
      const result = vi.fn(() => badgeQuery(enabled).result as { data: object })
      render(toolbar(defaultJourney, [{ ...badgeQuery(enabled), result }]))
      await waitFor(() => expect(result).toHaveBeenCalledOnce())
      expect(
        screen.queryByLabelText('AI editing enabled')
      ).not.toBeInTheDocument()
    }
  )

  it('shows the AI badge in the mobile title button and opens the same Journey Details', async () => {
    vi.mocked(useMediaQuery).mockReturnValue(false)
    render(toolbar(defaultJourney, [badgeQuery(true)]))
    fireEvent.click(screen.getByTestId('ToolbarMenuButton'))
    const menu = within(screen.getByRole('menu'))
    const badge = await menu.findByLabelText('AI editing enabled')
    expect(badge.closest('button')).toBe(
      menu.getByRole('button', { name: 'Click to edit' })
    )
    fireEvent.click(badge)
    await screen.findByTestId('JourneyDetailsDialog')
  })

  it.each([false, true])(
    'updates badges after a Pending response with the dialog closed: %s',
    async (closeDialog) => {
      const state = {
        __typename: 'JourneyAiEditingState',
        journeyId: 'journeyId',
        enabled: false,
        generation: '0',
        revision: '7',
        status: 'OFF',
        changeId: null
      }
      const settingQuery = (
        enabled: boolean,
        status: string
      ): MockLink.MockedResponse => ({
        request: { query: JOURNEY_AI_EDITING, variables: { id: 'journeyId' } },
        result: { data: { journeyAiEditing: { ...state, enabled, status } } }
      })
      render(
        <FlagsProvider flags={{ nextstepsMcp: true }}>
          {toolbar(defaultJourney, [
            badgeQuery(false),
            settingQuery(false, 'OFF'),
            settingQuery(false, 'OFF'),
            {
              request: { query: JOURNEY_AI_EDITING_SET, variables: () => true },
              error: new Error('PERMISSION_CHANGE_PENDING')
            },
            settingQuery(false, 'PENDING'),
            badgeQuery(false),
            settingQuery(true, 'ON')
          ])}
        </FlagsProvider>
      )
      fireEvent.click(screen.getByText(defaultJourney.journey.title))
      const toggle = await screen.findByRole('switch', {
        name: 'Allow AI editing'
      })
      await waitFor(() => expect(toggle).toBeEnabled())
      fireEvent.click(toggle)
      expect(screen.getByRole('status')).toHaveTextContent('Unsaved changes')
      expect(
        screen.queryByLabelText('AI editing enabled')
      ).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('Pending')
      )
      expect(
        screen.queryByLabelText('AI editing enabled')
      ).not.toBeInTheDocument()
      if (closeDialog) {
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
        )
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      }
      await waitFor(
        () =>
          expect(
            screen.getByLabelText('AI editing enabled')
          ).toBeInTheDocument(),
        { timeout: 5000 }
      )
      if (!closeDialog) expect(toggle).toBeChecked()
    },
    10000
  )

  it('hides the AI label on templates', () => {
    render(
      toolbar(
        {
          ...defaultJourney,
          journey: { ...defaultJourney.journey, template: true }
        },
        [badgeQuery(true)]
      )
    )
    expect(
      screen.queryByLabelText('AI editing enabled')
    ).not.toBeInTheDocument()
  })

  it('refreshes both saved badges after enabling and disabling in Journey Details', async () => {
    const state = {
      __typename: 'JourneyAiEditingState',
      journeyId: 'journeyId',
      enabled: false,
      generation: '0',
      revision: '7',
      status: 'OFF',
      changeId: null
    }
    const settingQuery = (enabled: boolean): MockLink.MockedResponse => ({
      request: { query: JOURNEY_AI_EDITING, variables: { id: 'journeyId' } },
      result: {
        data: {
          journeyAiEditing: {
            ...state,
            enabled,
            status: enabled ? 'ON' : 'OFF'
          }
        }
      }
    })
    const settingMutation = (enabled: boolean): MockLink.MockedResponse => ({
      request: {
        query: JOURNEY_AI_EDITING_SET,
        variables: (variables) => variables.enabled === enabled
      },
      result: {
        data: {
          journeyAiEditingSet: {
            ...state,
            enabled,
            status: enabled ? 'ON' : 'OFF'
          }
        }
      }
    })
    const listQuery = (enabled: boolean): MockLink.MockedResponse => ({
      request: { query: GET_ADMIN_JOURNEYS },
      result: {
        data: {
          journeys: [
            { ...listJourney, id: 'journeyId', aiEditingEnabled: enabled }
          ]
        }
      }
    })

    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        {toolbar(
          defaultJourney,
          [
            badgeQuery(false),
            listQuery(false),
            settingQuery(false),
            settingQuery(false),
            settingMutation(true),
            settingQuery(true),
            badgeQuery(true),
            listQuery(true),
            settingQuery(true),
            settingQuery(true),
            settingMutation(false),
            settingQuery(false),
            badgeQuery(false),
            listQuery(false)
          ],
          <JourneyListBadge />
        )}
      </FlagsProvider>
    )

    await screen.findByTestId('JourneyCard-journeyId')
    fireEvent.click(screen.getByText(defaultJourney.journey.title))
    const toggle = await screen.findByRole('switch', {
      name: 'Allow AI editing'
    })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(
      screen.queryByLabelText('AI editing enabled')
    ).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(
      screen.queryByLabelText('AI editing enabled')
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getAllByLabelText('AI editing enabled')).toHaveLength(2)
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    fireEvent.click(screen.getByText(defaultJourney.journey.title))
    const reopenedToggle = await screen.findByRole('switch', {
      name: 'Allow AI editing'
    })
    await waitFor(() => expect(reopenedToggle).toBeEnabled())
    fireEvent.click(reopenedToggle)
    expect(screen.getAllByLabelText('AI editing enabled')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(
        screen.queryByLabelText('AI editing enabled')
      ).not.toBeInTheDocument()
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
  })

  it('should render NextSteps logo on Toolbar', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByAltText('Next Steps')).toBeInTheDocument() // NextSteps logo
    expect(screen.getByTestId('NextStepsLogo')).toHaveAttribute(
      'href',
      '/?type=journeys'
    )
  })

  it('should render Back to Home tooltip on hover', async () => {
    render(toolbar(defaultJourney))
    fireEvent.mouseOver(screen.getByTestId('NextStepsLogo'))
    await waitFor(() => {
      expect(screen.getByText('Back to Home')).toBeInTheDocument()
    })
  })

  it('should navigate to journeys tab for regular journey', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByTestId('NextStepsLogo')).toHaveAttribute(
      'href',
      '/?type=journeys'
    )
  })

  it('should navigate to templates tab for local template', () => {
    const localTemplateJourney = {
      journey: {
        ...defaultJourney.journey,
        template: true,
        team: {
          id: 'team-123',
          title: 'Team Title',
          publicTitle: 'Public Title',
          __typename: 'Team'
        }
      } as unknown as Journey,
      renderMode: 'admin'
    }
    render(toolbar(localTemplateJourney))
    expect(screen.getByTestId('NextStepsLogo')).toHaveAttribute(
      'href',
      '/?type=templates'
    )
  })

  it('should render help scout beacon', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByTestId('HelpScoutBeaconIconButton')).toBeInTheDocument()
  })

  it('should render title, globe, dot, language and description on Toolbar', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByText('My Awesome Journey Title')).toBeInTheDocument()
    expect(screen.getByTestId('Globe1Icon')).toBeInTheDocument()
    expect(screen.getByText('English')).toBeInTheDocument()
    expect(screen.queryByTestId('DescriptionDot')).toBeInTheDocument()
    expect(
      screen.getByText('My Awesome Journey Description')
    ).toBeInTheDocument()
  })

  it('should not show dot if there is no description', () => {
    render(toolbar(noDescriptionJourney))
    expect(screen.queryByTestId('DescriptionDot')).not.toBeInTheDocument()
    expect(
      screen.queryByText('My Awesome Journey Description')
    ).not.toBeInTheDocument()
  })

  it('should open the title dialog when selected', async () => {
    render(toolbar(defaultJourney))

    fireEvent.click(screen.getByRole('button', { name: 'Click to edit' }))
    await waitFor(() => {
      expect(screen.getByTestId('JourneyDetailsDialog')).toBeInTheDocument()
    })
  })

  it('should render items stack on Toolbar', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByTestId('ItemsStack')).toBeInTheDocument()
  })

  it('should render menu button on Toolbar', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByTestId('ToolbarMenuButton')).toBeInTheDocument()
    expect(screen.getByTestId('MoreIcon')).toBeInTheDocument()
  })

  it('should render journey image', () => {
    render(toolbar(socialImageJourney))

    expect(
      screen.getByAltText('random image from unsplash')
    ).toBeInTheDocument()
    expect(screen.queryByTestId('GridEmptyIcon')).not.toBeInTheDocument()
  })

  it('should render Empty Grid icon for no social image', () => {
    render(toolbar(defaultJourney))
    expect(screen.getByTestId('GridEmptyIcon')).toBeInTheDocument()
  })

  it('should open the tooltip when the image is hovered over', async () => {
    render(toolbar(defaultJourney))
    fireEvent.mouseOver(screen.getByTestId('ToolbarSocialImage'))
    await waitFor(() => {
      expect(screen.getByText('Social Image')).toBeInTheDocument()
    })
  })

  it('should open the social preview when the image is clicked', () => {
    render(toolbar(socialImageJourney))

    expect(screen.getByText('activeSlide: 0')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('ToolbarSocialImage'))
    expect(screen.getByText('activeSlide: 1')).toBeInTheDocument()
  })

  it('should open analytics popover if users first time and update plausible viewed', async () => {
    const initialState = {
      showAnalytics: true
    } as unknown as EditorState

    const result = vi
      .fn()
      .mockReturnValue(mockUpdatePlausibleJourneyFlowViewed.result)

    const result2 = vi.fn().mockReturnValue({
      ...mockGetPlausibleJourneyFlowViewed.result,
      data: {
        journeyProfileUpdate: {
          id: 'journeyProfileId',
          plausibleJourneyFlowViewed: null,
          __typename: 'JourneyProfile'
        }
      }
    })

    render(
      <FlagsProvider flags={{ editorAnalytics: true }}>
        <MockedProvider
          mocks={[
            { ...mockUpdatePlausibleJourneyFlowViewed, result },
            { ...mockGetPlausibleJourneyFlowViewed, result: result2 }
          ]}
        >
          <SnackbarProvider>
            <JourneyProvider
              value={{
                journey: defaultJourney.journey,
                renderMode: 'admin'
              }}
            >
              <EditorProvider initialState={initialState}>
                <TestEditorState />
                <Toolbar />
                <Slider />
              </EditorProvider>
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      </FlagsProvider>
    )
    await waitFor(() => expect(result2).toHaveBeenCalled())
    expect(screen.getByText('New Feature Feedback')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Feedback' }))
    await waitFor(() => expect(window.Beacon).toHaveBeenCalledWith('open'))
    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(screen.queryByText('New Feature Feedback')).not.toBeInTheDocument()
  })

  it('should not open analytics popover if user has already enabled analytics before', async () => {
    const initialState = {
      showAnalytics: true
    } as unknown as EditorState

    const result = vi
      .fn()
      .mockReturnValue(mockGetPlausibleJourneyFlowViewed.result)

    render(
      <FlagsProvider flags={{ editorAnalytics: true }}>
        <MockedProvider
          mocks={[
            mockUpdatePlausibleJourneyFlowViewed,
            { ...mockGetPlausibleJourneyFlowViewed, result }
          ]}
        >
          <SnackbarProvider>
            <JourneyProvider
              value={{
                journey: defaultJourney.journey,
                renderMode: 'admin'
              }}
            >
              <EditorProvider initialState={initialState}>
                <TestEditorState />
                <Toolbar />
                <Slider />
              </EditorProvider>
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      </FlagsProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(screen.queryByText('New Feature Feedback')).not.toBeInTheDocument()
  })

  function toolbar(
    journey,
    mocks: MockLink.MockedResponse[] = [badgeQuery(false)],
    additionalContent?: ReactElement
  ): ReactElement {
    return (
      <MockedProvider mocks={mocks}>
        <SnackbarProvider>
          <JourneyProvider value={journey}>
            <EditorProvider>
              <TestEditorState />
              <Toolbar />
              <Slider />
              {additionalContent}
            </EditorProvider>
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
  }
})

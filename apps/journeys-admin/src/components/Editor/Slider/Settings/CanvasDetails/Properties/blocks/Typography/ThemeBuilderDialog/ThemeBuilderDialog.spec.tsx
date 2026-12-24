import { MockedProvider } from '@apollo/client/testing/react'
import useMediaQuery from '@mui/material/useMediaQuery'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SnackbarProvider, enqueueSnackbar } from 'notistack'
import { type Mock } from 'vitest'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { FontFamily } from '@core/shared/ui/fontFamilies'

import {
  JourneyStatus,
  ThemeMode,
  ThemeName
} from '../../../../../../../../../../__generated__/globalTypes'
import { JourneyFields } from '../../../../../../../../../../__generated__/JourneyFields'

import {
  JOURNEY_FONTS_CREATE,
  JOURNEY_FONTS_UPDATE,
  ThemeBuilderDialog
} from './ThemeBuilderDialog'

vi.mock('@mui/material/useMediaQuery', async () => ({
  __esModule: true,
  default: vi.fn()
}))

// Mock notistack
vi.mock('notistack', async () => ({
  ...(await vi.importActual('notistack')),
  enqueueSnackbar: vi.fn()
}))

describe('ThemeBuilderDialog', () => {
  const handleClose = vi.fn()

  const mockJourney: JourneyFields = {
    __typename: 'Journey',
    id: 'journey-id',
    slug: 'test-journey',
    title: 'Test Journey',
    description: 'Test description',
    status: JourneyStatus.draft,
    language: {
      __typename: 'Language',
      id: 'language-id',
      bcp47: 'en',
      iso3: 'eng',
      name: []
    },
    createdAt: '2021-11-19T12:34:56.789Z',
    updatedAt: '2021-11-19T12:34:56.789Z',
    publishedAt: null,
    featuredAt: null,
    themeName: ThemeName.base,
    themeMode: ThemeMode.light,
    strategySlug: null,
    seoTitle: null,
    seoDescription: null,
    template: null,
    blocks: [],
    primaryImageBlock: null,
    creatorDescription: null,
    creatorImageBlock: null,
    userJourneys: [],
    chatButtons: [],
    host: null,
    team: null,
    tags: [],
    website: null,
    showShareButton: null,
    showLikeButton: null,
    showDislikeButton: null,
    displayTitle: null,
    logoImageBlock: null,
    menuButtonIcon: null,
    menuStepBlock: null,
    socialNodeX: null,
    socialNodeY: null,
    journeyTheme: {
      __typename: 'JourneyTheme',
      id: 'theme-id',
      headerFont: FontFamily.Montserrat,
      bodyFont: FontFamily.Inter,
      labelFont: FontFamily.Nunito
    },
    journeyCustomizationDescription: null,
    journeyCustomizationFields: [],
    fromTemplateId: null,
    customizable: null,
    showAssistant: null
  }

  const mockJourneyWithoutTheme: JourneyFields = {
    ...mockJourney,
    journeyTheme: null
  }

  const updateMock = {
    request: {
      query: JOURNEY_FONTS_UPDATE,
      variables: {
        id: 'theme-id',
        input: {
          headerFont: FontFamily.Montserrat,
          bodyFont: FontFamily.Inter,
          labelFont: FontFamily.Nunito
        }
      }
    },
    result: vi.fn(() => {
      return {
        data: {
          journeyThemeUpdate: {
            __typename: 'JourneyTheme',
            id: 'theme-id',
            journeyId: 'journey-id',
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      }
    })
  }

  const createMock = {
    request: {
      query: JOURNEY_FONTS_CREATE,
      variables: {
        input: {
          journeyId: 'journey-id',
          headerFont: FontFamily.Montserrat,
          bodyFont: FontFamily.Montserrat,
          labelFont: FontFamily.Montserrat
        }
      }
    },
    result: vi.fn(() => {
      return {
        data: {
          journeyThemeCreate: {
            __typename: 'JourneyTheme',
            id: 'new-theme-id',
            journeyId: 'journey-id',
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Montserrat,
            labelFont: FontFamily.Montserrat
          }
        }
      }
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    ;(useMediaQuery as Mock).mockImplementation(() => true)
  })

  it('should render correctly when open', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByText('Select Fonts')).toBeInTheDocument()
    expect(screen.getByText('Cancel')).toBeInTheDocument()
    expect(screen.getByText('Confirm')).toBeInTheDocument()
  })

  it('should group the action buttons together at the end of the footer', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const cancelButton = screen.getByRole('button', { name: 'Cancel' })
    const confirmButton = screen.getByRole('button', { name: 'Confirm' })
    const actions = cancelButton.parentElement

    // both buttons share one flex row, spaced by gap rather than margins
    // (StyledDialog zeroes marginLeft on non-first DialogActions children)
    expect(confirmButton.parentElement).toBe(actions)
    expect(actions).toHaveStyle({ display: 'flex', flexDirection: 'row' })

    // the size is theme-derived — spacing(2) is 8px under the app theme but
    // 16px under MUI's default, so assert a gap exists, not its exact px
    const { gap } = getComputedStyle(actions as Element)
    expect(['', 'normal', '0px']).not.toContain(gap)

    // the row stays content-width. DialogActions already right-aligns its
    // children, so a full-width row is what flung the buttons to opposite
    // corners — this is the assertion that guards the original bug
    expect(actions).not.toHaveStyle({ width: '100%' })

    // Cancel precedes Confirm so Confirm stays the rightmost action
    expect(
      cancelButton.compareDocumentPosition(confirmButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('should initialize with journey theme values', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(
      screen.getByRole('combobox', { name: 'Header Text' })
    ).toHaveTextContent(FontFamily.Montserrat)
    expect(
      screen.getByRole('combobox', { name: 'Body Text' })
    ).toHaveTextContent(FontFamily.Inter)
    expect(
      screen.getByRole('combobox', { name: 'Label Text' })
    ).toHaveTextContent(FontFamily.Nunito)
  })

  it('should show Montserrat in dropdowns when journey theme is null', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <JourneyProvider
            value={{ journey: mockJourneyWithoutTheme, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(
      screen.getByRole('combobox', { name: 'Header Text' })
    ).toHaveTextContent(FontFamily.Montserrat)
    expect(
      screen.getByRole('combobox', { name: 'Body Text' })
    ).toHaveTextContent(FontFamily.Montserrat)
    expect(
      screen.getByRole('combobox', { name: 'Label Text' })
    ).toHaveTextContent(FontFamily.Montserrat)
  })

  it('should call onClose when cancel button is clicked', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Cancel'))
    expect(handleClose).toHaveBeenCalled()
  })

  it('saves the default for a missing font while keeping the other selections', async () => {
    const result = vi.fn(updateMock.result)
    const journey: JourneyFields = {
      ...mockJourney,
      journeyTheme: {
        __typename: 'JourneyTheme',
        id: 'theme-id',
        headerFont: null,
        bodyFont: FontFamily.Inter,
        labelFont: FontFamily.Nunito
      }
    }
    render(
      <SnackbarProvider>
        <MockedProvider mocks={[{ ...updateMock, result }]}>
          <JourneyProvider value={{ journey, renderMode: 'admin' }}>
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    fireEvent.click(screen.getByText('Confirm'))
    await waitFor(() => expect(result).toHaveBeenCalledOnce())
  })

  it('should update journey fonts when confirm is clicked and theme exists', async () => {
    render(
      <SnackbarProvider>
        <MockedProvider mocks={[updateMock]}>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))

    await waitFor(() => {
      expect(updateMock.result).toHaveBeenCalled()
    })
    expect(handleClose).toHaveBeenCalled()
    expect(enqueueSnackbar).toHaveBeenCalledWith('Fonts updated', {
      variant: 'success',
      preventDuplicate: true
    })
  })

  it('should create journey fonts when confirm is clicked and theme does not exist', async () => {
    render(
      <SnackbarProvider>
        <MockedProvider mocks={[createMock]}>
          <JourneyProvider
            value={{ journey: mockJourneyWithoutTheme, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))
    await waitFor(() => {
      expect(createMock.result).toHaveBeenCalled()
    })
    expect(handleClose).toHaveBeenCalled()
    expect(enqueueSnackbar).toHaveBeenCalledWith('Theme created', {
      variant: 'success',
      preventDuplicate: true
    })
  })

  it('should show error snackbar when update fails', async () => {
    const errorMock = {
      request: {
        query: JOURNEY_FONTS_UPDATE,
        variables: {
          id: 'theme-id',
          input: {
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      },
      error: new Error('Update failed')
    }
    render(
      <SnackbarProvider>
        <MockedProvider mocks={[errorMock]}>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))
    await waitFor(() => {
      expect(enqueueSnackbar).toHaveBeenCalledWith('Failed to update fonts', {
        variant: 'error',
        preventDuplicate: true
      })
    })
  })

  it('should show error snackbar when theme creation fails', async () => {
    const errorMock = {
      request: {
        query: JOURNEY_FONTS_CREATE,
        variables: {
          input: {
            journeyId: 'journey-id',
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Montserrat,
            labelFont: FontFamily.Montserrat
          }
        }
      },
      error: new Error('Create failed')
    }

    render(
      <SnackbarProvider>
        <MockedProvider mocks={[errorMock]}>
          <JourneyProvider
            value={{ journey: mockJourneyWithoutTheme, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))
    await waitFor(() => {
      expect(enqueueSnackbar).toHaveBeenCalledWith('Failed to create theme', {
        variant: 'error',
        preventDuplicate: true
      })
    })
  })

  it('should disable confirm button and show a spinner while loading', async () => {
    const loadingMock = {
      delay: 30,
      request: {
        query: JOURNEY_FONTS_UPDATE,
        variables: {
          id: 'theme-id',
          input: {
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      },
      result: vi.fn(() => {
        return {
          data: {
            journeyThemeUpdate: {
              __typename: 'JourneyTheme',
              id: 'theme-id',
              journeyId: 'journey-id',
              headerFont: FontFamily.Montserrat,
              bodyFont: FontFamily.Inter,
              labelFont: FontFamily.Nunito
            }
          }
        }
      })
    }

    render(
      <SnackbarProvider>
        <MockedProvider mocks={[loadingMock]}>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))
    expect(screen.getByText('Confirm')).toBeDisabled()

    // without the spinner the whole dialog greys out with no sign of progress
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
  })

  it('should disable the close affordances while fonts are saving', async () => {
    const loadingMock = {
      delay: 30,
      request: {
        query: JOURNEY_FONTS_UPDATE,
        variables: {
          id: 'theme-id',
          input: {
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      },
      result: {
        data: {
          journeyThemeUpdate: {
            __typename: 'JourneyTheme',
            id: 'theme-id',
            journeyId: 'journey-id',
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      }
    }

    render(
      <SnackbarProvider>
        <MockedProvider mocks={[loadingMock]}>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))

    // a disabled button swallows its own clicks, so this covers the buttons
    // only — the handleClose guard is exercised by the test below
    expect(screen.getByText('Cancel')).toBeDisabled()
    expect(screen.getByTestId('dialog-close-button')).toBeDisabled()

    await waitFor(() => expect(handleClose).toHaveBeenCalled())
  })

  it('should not close on escape or backdrop click while fonts are saving', async () => {
    const loadingMock = {
      delay: 60,
      request: {
        query: JOURNEY_FONTS_UPDATE,
        variables: {
          id: 'theme-id',
          input: {
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      },
      result: {
        data: {
          journeyThemeUpdate: {
            __typename: 'JourneyTheme',
            id: 'theme-id',
            journeyId: 'journey-id',
            headerFont: FontFamily.Montserrat,
            bodyFont: FontFamily.Inter,
            labelFont: FontFamily.Nunito
          }
        }
      }
    }

    render(
      <SnackbarProvider>
        <MockedProvider mocks={[loadingMock]}>
          <JourneyProvider
            value={{ journey: mockJourney, renderMode: 'admin' }}
          >
            <ThemeBuilderDialog open onClose={handleClose} />
          </JourneyProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    fireEvent.click(screen.getByText('Confirm'))

    // escape and backdrop bypass the disabled buttons entirely, so these are
    // the paths the handleClose guard actually has to block
    fireEvent.keyDown(screen.getByRole('dialog'), {
      key: 'Escape',
      code: 'Escape'
    })
    expect(handleClose).not.toHaveBeenCalled()

    fireEvent.click(document.querySelector('.MuiBackdrop-root') as Element)
    expect(handleClose).not.toHaveBeenCalled()

    // once the mutation settles the dialog closes itself
    await waitFor(() => expect(handleClose).toHaveBeenCalled())
  })
})

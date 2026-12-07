import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextRouter, useRouter } from 'next/router'
import { SnackbarProvider } from 'notistack'
import { type MockedFunction } from 'vitest'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { useAdminJourneysQuery } from '../../libs/useAdminJourneysQuery'
import { ThemeProvider } from '../ThemeProvider'

import { SortOrder } from './JourneySort'

import { JourneyList } from '.'

vi.mock('next/router', () => ({
  __esModule: true,
  useRouter: vi.fn(() => {
    return {
      query: {
        status: 'active',
        type: 'journeys'
      },
      push: vi.fn(),
      events: {
        on: vi.fn(),
        off: vi.fn()
      }
    }
  })
}))

vi.mock('../../libs/useAdminJourneysQuery', () => ({
  __esModule: true,
  useAdminJourneysQuery: vi.fn()
}))

// Records each time the stubbed TemplateGalleryPageList's `event` effect
// fires with a defined event, so the repeat-dispatch test (NES-1891) can
// assert against the real JourneyList dispatcher.
const { templateGalleryEventFirings } = vi.hoisted(() => ({
  templateGalleryEventFirings: [] as string[]
}))

// TemplateGalleryPageList is exercised by its own spec. Here we stub it to
// surface the inline mobile info trigger (NES-1686) when the parent passes
// `onOpenInfo`, plus a button that emits a bulk-action event through
// `onEvent` and an effect keyed on `event` — the same shape as the real
// component's bulk-action effect — without standing up its Apollo queries.
vi.mock('../TemplateGalleryPageList', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react')
  return {
    __esModule: true,
    TemplateGalleryPageList: ({
      onOpenInfo,
      event,
      onEvent
    }: {
      onOpenInfo?: () => void
      event?: string
      onEvent?: (event: 'archiveAllActive') => void
    }) => {
      useEffect(() => {
        if (event != null) templateGalleryEventFirings.push(event)
      }, [event])
      return (
        <>
          {onOpenInfo != null && (
            <button
              type="button"
              data-testid="TemplateInfoPanelMobileTrigger"
              aria-label="Open template info"
              onClick={onOpenInfo}
            >
              Open template info
            </button>
          )}
          <button
            type="button"
            data-testid="TemplateGalleryArchiveAll"
            onClick={() => onEvent?.('archiveAllActive')}
          >
            Archive All
          </button>
        </>
      )
    }
  }
})

const mockedUseRouter = useRouter as MockedFunction<typeof useRouter>
const mockedUseAdminJourneysQuery = useAdminJourneysQuery as MockedFunction<
  typeof useAdminJourneysQuery
>

describe('JourneyList', () => {
  let originalSetItem: typeof Storage.prototype.setItem

  beforeAll(() => {
    originalSetItem = Storage.prototype.setItem
  })

  beforeEach(() => {
    mockedUseAdminJourneysQuery.mockReturnValue({
      refetch: vi.fn()
    } as unknown as ReturnType<typeof useAdminJourneysQuery>)
    sessionStorage.clear()
  })

  it('should render tab panel', () => {
    const { getByRole } = render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(getByRole('tablist')).toBeInTheDocument()
  })

  it('should show add journey button', () => {
    const { getByRole } = render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })

  it('should show add journey button on active tab', () => {
    mockedUseRouter.mockReturnValue({
      query: { status: 'active', type: 'journeys' },
      events: {
        on: vi.fn(),
        off: vi.fn()
      }
    } as unknown as NextRouter)
    const { getByRole } = render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })

  it('should hide add journey button on trashed tab', () => {
    mockedUseRouter.mockReturnValue({
      query: { status: 'trashed', type: 'journeys' },
      events: {
        on: vi.fn(),
        off: vi.fn()
      }
    } as unknown as NextRouter)
    const { queryByRole } = render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(queryByRole('button', { name: 'Add' })).toBeNull()
  })

  it('should hide add journey button on archived tab', () => {
    mockedUseRouter.mockReturnValue({
      query: { status: 'archived', type: 'journeys' },
      events: {
        on: vi.fn(),
        off: vi.fn()
      }
    } as unknown as NextRouter)
    const { queryByRole } = render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(queryByRole('button', { name: 'Add' })).toBeNull()
  })

  it('should hide add journey button when type is templates', () => {
    mockedUseRouter.mockReturnValue({
      query: { status: 'active', type: 'templates' },
      events: {
        on: vi.fn(),
        off: vi.fn()
      }
    } as unknown as NextRouter)
    const { queryByRole } = render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )
    expect(queryByRole('button', { name: 'Add' })).toBeNull()
  })

  it('should call refetch when route changes to /publisher', () => {
    const onMock = vi.fn()
    const offMock = vi.fn()

    mockedUseRouter.mockReturnValue({
      query: { status: 'active', type: 'journeys' },
      events: {
        on: onMock,
        off: offMock
      }
    } as unknown as NextRouter)

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const handler = onMock.mock.calls[0][1] as (url: string) => void

    handler('/publisher')
    expect(mockedUseAdminJourneysQuery().refetch).toHaveBeenCalledTimes(1)
  })

  it('should call refetch when route changes to /', () => {
    const onMock = vi.fn()
    const offMock = vi.fn()

    mockedUseRouter.mockReturnValue({
      query: { status: 'active', type: 'journeys' },
      events: {
        on: onMock,
        off: offMock
      }
    } as unknown as NextRouter)

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const handler = onMock.mock.calls[0][1] as (url: string) => void

    handler('/')
    expect(mockedUseAdminJourneysQuery().refetch).toHaveBeenCalledTimes(1)
  })

  it('should not call refetch when router changes to some other route', () => {
    const onMock = vi.fn()
    const offMock = vi.fn()

    mockedUseRouter.mockReturnValue({
      query: { status: 'active', type: 'journeys' },
      events: {
        on: onMock,
        off: offMock
      }
    } as unknown as NextRouter)

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const handler = onMock.mock.calls[0][1] as (url: string) => void

    handler('/random')
    expect(mockedUseAdminJourneysQuery().refetch).not.toHaveBeenCalled()
  })

  it('should display "title" in session storage when sorting by name is selected', async () => {
    const user = userEvent.setup()
    Storage.prototype.setItem = vi.fn()

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    await user.click(screen.getByRole('button', { name: 'Sort By' }))
    await user.click(screen.getByText('Name'))

    expect(sessionStorage.setItem).toHaveBeenCalledWith(
      'journeyListSortBy',
      SortOrder.TITLE
    )
    expect(screen.getByText('Sort By: Name')).toBeInTheDocument()
  })

  it('should display "updated at" in session storage when sorting by last modified is selected', async () => {
    const user = userEvent.setup()
    Storage.prototype.setItem = vi.fn()

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    await user.click(screen.getByRole('button', { name: 'Sort By' }))
    await user.click(screen.getByText('Name'))

    await user.click(screen.getByRole('button', { name: 'Sort By' }))
    await user.click(screen.getByText('Last Modified'))

    expect(sessionStorage.setItem).toHaveBeenCalledWith(
      'journeyListSortBy',
      SortOrder.UPDATED_AT
    )
    expect(screen.getByText('Sort By: Last Modified')).toBeInTheDocument()
  })

  it('should display "created at" in session storage when sorting by date created is selected', async () => {
    const user = userEvent.setup()
    Storage.prototype.setItem = vi.fn()

    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    await user.click(screen.getByRole('button', { name: 'Sort By' }))
    await user.click(screen.getByText('Date Created'))

    expect(sessionStorage.setItem).toHaveBeenCalledWith(
      'journeyListSortBy',
      SortOrder.CREATED_AT
    )
    expect(screen.getByText('Sort By: Date Created')).toBeInTheDocument()
  })

  it('should restore sort order from session storage when returning to the page', async () => {
    // resets setItem mock, so that 'journeysListSortBy' in sessionStorage can be set before render
    Storage.prototype.setItem = originalSetItem
    sessionStorage.setItem('journeyListSortBy', SortOrder.TITLE)
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyList />
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    await waitFor(() => {
      const sortButton = screen.getByRole('button', { name: 'Sort By' })
      expect(sortButton).toHaveTextContent('Sort By: Name')
    })
    expect(sessionStorage.getItem('journeyListSortBy')).toBe(SortOrder.TITLE)
  })

  describe('Template Info side panel (NES-1538)', () => {
    function renderWithFlags(flags: { teamTemplateCollection?: boolean }) {
      return render(
        <SnackbarProvider>
          <MockedProvider>
            <ThemeProvider>
              <FlagsProvider flags={flags}>
                <JourneyList />
              </FlagsProvider>
            </ThemeProvider>
          </MockedProvider>
        </SnackbarProvider>
      )
    }

    it('renders the desktop panel and mobile trigger when teamTemplateCollection is on and the templates tab is active', () => {
      mockedUseRouter.mockReturnValue({
        query: { status: 'active', type: 'templates' },
        events: { on: vi.fn(), off: vi.fn() }
      } as unknown as NextRouter)

      renderWithFlags({ teamTemplateCollection: true })

      expect(screen.getByTestId('TemplateInfoPanelDesktop')).toBeInTheDocument()
      expect(
        screen.getByTestId('TemplateInfoPanelMobileTrigger')
      ).toBeInTheDocument()
    })

    it('renders nothing on the journeys tab even with the flag on', () => {
      mockedUseRouter.mockReturnValue({
        query: { status: 'active', type: 'journeys' },
        events: { on: vi.fn(), off: vi.fn() }
      } as unknown as NextRouter)

      renderWithFlags({ teamTemplateCollection: true })

      expect(
        screen.queryByTestId('TemplateInfoPanelDesktop')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByTestId('TemplateInfoPanelMobileTrigger')
      ).not.toBeInTheDocument()
    })

    it('renders nothing when teamTemplateCollection is off (local template surface unavailable)', () => {
      mockedUseRouter.mockReturnValue({
        query: { status: 'active', type: 'templates' },
        events: { on: vi.fn(), off: vi.fn() }
      } as unknown as NextRouter)

      renderWithFlags({ teamTemplateCollection: false })

      expect(
        screen.queryByTestId('TemplateInfoPanelDesktop')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByTestId('TemplateInfoPanelMobileTrigger')
      ).not.toBeInTheDocument()
    })

    // MUI's `SwipeableDrawer` keeps the drawer Stack mounted even with
    // `disableSwipeToOpen`, so its `data-testid` cannot signal open/close.
    // The *Modal portal wrapper* (with `role="presentation"`) is the only
    // attribute that mounts and unmounts with the drawer's open state — and
    // because this spec stubs `TemplateGalleryPageList` to a plain button,
    // no other `presentation`-role element exists in the render tree.
    it('mounts the mobile drawer modal when the trigger button is clicked', () => {
      mockedUseRouter.mockReturnValue({
        query: { status: 'active', type: 'templates' },
        events: { on: vi.fn(), off: vi.fn() }
      } as unknown as NextRouter)

      renderWithFlags({ teamTemplateCollection: true })

      expect(screen.queryByRole('presentation')).not.toBeInTheDocument()

      fireEvent.click(screen.getByTestId('TemplateInfoPanelMobileTrigger'))

      expect(screen.getByRole('presentation')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Close template info' })
      ).toBeInTheDocument()
    })

    it('unmounts the mobile drawer modal when the X button is clicked', async () => {
      mockedUseRouter.mockReturnValue({
        query: { status: 'active', type: 'templates' },
        events: { on: vi.fn(), off: vi.fn() }
      } as unknown as NextRouter)

      renderWithFlags({ teamTemplateCollection: true })

      fireEvent.click(screen.getByTestId('TemplateInfoPanelMobileTrigger'))
      expect(screen.getByRole('presentation')).toBeInTheDocument()

      fireEvent.click(
        screen.getByRole('button', { name: 'Close template info' })
      )

      await waitFor(() =>
        expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
      )
    })
  })

  describe('bulk-action events (NES-1891)', () => {
    beforeEach(() => {
      templateGalleryEventFirings.length = 0
    })

    it('delivers the same bulk action again when it is repeated straight away', () => {
      mockedUseRouter.mockReturnValue({
        query: { status: 'active', type: 'templates' },
        events: { on: vi.fn(), off: vi.fn() }
      } as unknown as NextRouter)

      render(
        <SnackbarProvider>
          <MockedProvider>
            <ThemeProvider>
              <FlagsProvider flags={{ teamTemplateCollection: true }}>
                <JourneyList />
              </FlagsProvider>
            </ThemeProvider>
          </MockedProvider>
        </SnackbarProvider>
      )

      // e.g. ⋮ → Archive All, Cancel, then ⋮ → Archive All again within 1s
      fireEvent.click(screen.getByTestId('TemplateGalleryArchiveAll'))
      fireEvent.click(screen.getByTestId('TemplateGalleryArchiveAll'))

      expect(templateGalleryEventFirings).toEqual([
        'archiveAllActive',
        'archiveAllActive'
      ])
    })
  })
})

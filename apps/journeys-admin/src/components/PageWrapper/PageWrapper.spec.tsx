import { MockedProvider } from '@apollo/client/testing/react'
import useMediaQuery from '@mui/material/useMediaQuery'
import { act, fireEvent, render, screen } from '@testing-library/react'
import mockRouter from 'next-router-mock'
import { type Mock } from 'vitest'

import { User } from '../../libs/auth/authContext'

import { PageWrapper } from '.'

vi.mock('@mui/material/useMediaQuery', () => ({
  __esModule: true,
  default: vi.fn()
}))

describe('PageWrapper', () => {
  describe('MainPanel', () => {
    it('should show main header title', () => {
      const { getByRole } = render(
        <MockedProvider>
          <PageWrapper title="Page title" />
        </MockedProvider>
      )
      expect(getByRole('main')).toHaveTextContent('Page title')
    })

    it('should show back button', () => {
      const { getByTestId } = render(
        <MockedProvider>
          <PageWrapper title="Page title" backHref="/" />
        </MockedProvider>
      )
      expect(getByTestId('ChevronLeftIcon').parentElement).toHaveAttribute(
        'href',
        '/'
      )
    })

    it('should not show main panel header', () => {
      const { queryByText } = render(
        <MockedProvider>
          <PageWrapper title="Page Title" showMainHeader={false} />
        </MockedProvider>
      )
      expect(queryByText('Page Title')).not.toBeInTheDocument()
    })

    it('should show main header children', () => {
      const { getByRole } = render(
        <MockedProvider>
          <PageWrapper
            title="Page title"
            mainHeaderChildren={<>Custom Content</>}
          />
        </MockedProvider>
      )
      expect(getByRole('main')).toHaveTextContent('Custom Content')
    })

    it('should show main body children', () => {
      const { getByTestId } = render(
        <MockedProvider>
          <PageWrapper title="Page title">
            <div>Child</div>
          </PageWrapper>
        </MockedProvider>
      )
      expect(getByTestId('main-body')).toHaveTextContent('Child')
    })

    it('should show bottom panel children', () => {
      const { getByTestId } = render(
        <MockedProvider>
          <PageWrapper
            title="Page title"
            bottomPanelChildren={<div>Bottom Panel</div>}
          >
            <div>Child</div>
          </PageWrapper>
        </MockedProvider>
      )
      expect(getByTestId('bottom-panel')).toHaveTextContent('Bottom Panel')
    })
  })

  describe('SidePanel', () => {
    it('should show the side panel', () => {
      const { getByTestId } = render(
        <MockedProvider>
          <PageWrapper
            title="Page title"
            sidePanelTitle="Side Panel"
            sidePanelChildren={<div>Drawer</div>}
          />
        </MockedProvider>
      )
      expect(getByTestId('side-header')).toHaveTextContent('Side Panel')
      expect(getByTestId('side-body')).toHaveTextContent('Drawer')
    })

    it('should show the custom side panel', () => {
      const { getByText } = render(
        <MockedProvider>
          <PageWrapper
            title="Page title"
            customSidePanel={<div>Custom Drawer</div>}
          />
        </MockedProvider>
      )
      expect(getByText('Custom Drawer')).toBeInTheDocument()
    })
  })

  describe('Navigation', () => {
    const user: User = {
      id: 'userId',
      uid: 'userId',
      email: 'user@example.com',
      displayName: 'Test User',
      photoURL: null,
      phoneNumber: null,
      emailVerified: true,
      token: 'mock-token',
      isAnonymous: false,
      providerId: 'google.com'
    }

    afterEach(() => {
      vi.resetAllMocks()
    })

    it('should show the side nav bar', () => {
      ;(useMediaQuery as Mock).mockImplementation(() => true)

      const { getByTestId, getByText, queryByRole } = render(
        <MockedProvider>
          <PageWrapper title="Active Journeys" />
        </MockedProvider>
      )
      expect(
        queryByRole('button', { name: 'open-drawer' })
      ).not.toBeInTheDocument()

      fireEvent.click(getByTestId('NavigationListItemToggle'))
      expect(getByText('Projects')).toBeInTheDocument()
    })

    it('should show NavigationDrawer when showNavBar is true and user is provided', () => {
      render(
        <MockedProvider>
          <PageWrapper title="Templates" showNavBar user={user} />
        </MockedProvider>
      )
      expect(screen.getByTestId('NavigationDrawer')).toBeInTheDocument()
      expect(
        screen.getByTestId('NavigationListItemTemplates')
      ).toBeInTheDocument()
    })

    it('should not show NavigationDrawer when showNavBar is false', () => {
      render(
        <MockedProvider>
          <PageWrapper title="Templates" showNavBar={false} user={user} />
        </MockedProvider>
      )
      expect(screen.queryByTestId('NavigationDrawer')).not.toBeInTheDocument()
    })
  })

  describe('HelpScoutBeacon', () => {
    beforeEach(() => {
      window.Beacon = vi.fn()
    })

    afterEach(() => {
      vi.resetAllMocks()
    })

    it('should render HelpScoutBeacon with fab variant when showAppHeader is true', () => {
      const { getByTestId } = render(
        <MockedProvider>
          <PageWrapper showAppHeader={true} title="Page title" />
        </MockedProvider>
      )
      expect(getByTestId('HelpScoutBeaconFab')).toBeInTheDocument()
    })

    it('should not render HelpScoutBeacon fab when showAppHeader is false', () => {
      const { queryByTestId } = render(
        <MockedProvider>
          <PageWrapper showAppHeader={false} title="Page title" />
        </MockedProvider>
      )
      expect(queryByTestId('HelpScoutBeaconFab')).not.toBeInTheDocument()
    })

    it('should render HelpScoutBeacon fab by default', () => {
      const { getByTestId } = render(
        <MockedProvider>
          <PageWrapper title="Page title" />
        </MockedProvider>
      )
      expect(getByTestId('HelpScoutBeaconFab')).toBeInTheDocument()
    })
  })

  describe('Scroll position', () => {
    function trackScrollTop(
      element: HTMLElement,
      initial: number
    ): {
      value: () => number
    } {
      let scrollTop = initial
      Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value
        }
      })
      return { value: () => scrollTop }
    }

    it('should scroll back to the top when the page path changes', async () => {
      mockRouter.setCurrentUrl('/templates/template-1')
      render(
        <MockedProvider>
          <PageWrapper title="Page title" />
        </MockedProvider>
      )
      const body = trackScrollTop(screen.getByTestId('MainPanelBody'), 800)
      const wrapper = trackScrollTop(
        screen.getByTestId('JourneysAdminPageWrapper'),
        600
      )

      await act(async () => {
        await mockRouter.push('/templates/template-2')
      })

      expect(body.value()).toBe(0)
      expect(wrapper.value()).toBe(0)
    })

    it('should keep the scroll position when only the query changes', async () => {
      mockRouter.setCurrentUrl('/templates')
      render(
        <MockedProvider>
          <PageWrapper title="Page title" />
        </MockedProvider>
      )
      const body = trackScrollTop(screen.getByTestId('MainPanelBody'), 800)

      await act(async () => {
        await mockRouter.push('/templates?tagIds=tag-1')
      })

      expect(body.value()).toBe(800)
    })
  })
})

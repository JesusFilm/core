import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import mockRouter from 'next-router-mock'
// eslint-disable-next-line no-restricted-imports
import { I18nextProvider } from 'react-i18next'

import { JourneyMenuButtonIcon } from '../../../__generated__/globalTypes'
import { JourneyProvider } from '../../libs/JourneyProvider'
import { defaultJourney } from '../TemplateView/data'

import { StepHeader } from '.'

vi.mock('next/legacy/image', () => ({
  __esModule: true,
  default: vi.fn(
    ({ priority, blurDataURL, objectFit, objectPosition, ...props }) => {
      return <img {...props} />
    }
  )
}))

describe('StepHeader', () => {
  it.each(['{Enter}', ' '])(
    'announces Journey Appearance in the editor and preserves its action with %s',
    async (key) => {
      const user = userEvent.setup()
      const onHeaderClick = vi.fn()
      mockRouter.setCurrentUrl('/journeys/journeyId')
      const push = vi.spyOn(mockRouter, 'push')
      const i18n = createInstance()
      await i18n.init({
        lng: 'fr',
        fallbackLng: 'fr',
        resources: {
          fr: {
            'libs-journeys-ui': {
              Home: 'Accueil',
              'Journey Appearance': 'Apparence du parcours'
            }
          }
        }
      })
      render(
        <I18nextProvider i18n={i18n}>
          <JourneyProvider
            value={{
              renderMode: 'admin',
              journey: {
                ...defaultJourney,
                website: true,
                logoImageBlock: {
                  __typename: 'ImageBlock',
                  id: 'logoImageBlockId',
                  src: 'https://example.com/logo.png',
                  alt: 'Logo',
                  parentBlockId: null,
                  parentOrder: null,
                  height: 10,
                  width: 10,
                  blurhash: 'blurhash',
                  scale: 100,
                  focalLeft: 50,
                  focalTop: 50,
                  customizable: null
                }
              }
            }}
          >
            <StepHeader onHeaderClick={onHeaderClick} />
          </JourneyProvider>
        </I18nextProvider>
      )

      await user.tab()
      expect(
        screen.getByRole('button', { name: 'Apparence du parcours' })
      ).toHaveFocus()
      expect(
        screen.queryByRole('button', { name: 'Accueil' })
      ).not.toBeInTheDocument()
      await user.keyboard(key)
      expect(onHeaderClick).toHaveBeenCalledTimes(1)
      expect(push).not.toHaveBeenCalled()
      push.mockRestore()
    }
  )

  it('should handleClick', () => {
    const onHeaderClick = vi.fn()
    render(<StepHeader onHeaderClick={onHeaderClick} />)

    fireEvent.click(screen.getByTestId('JourneysStepHeader'))
    expect(onHeaderClick).toHaveBeenCalled()
  })

  it('should render journey elements', () => {
    render(<StepHeader />)

    expect(screen.getByTestId('InformationButton')).toBeInTheDocument()
    expect(screen.getByTestId('pagination-bullets')).toBeInTheDocument()
  })

  it('should render website elements', () => {
    render(
      <JourneyProvider
        value={{
          journey: {
            ...defaultJourney,
            website: true,
            menuButtonIcon: JourneyMenuButtonIcon.home3,
            displayTitle: 'Journey display title',
            logoImageBlock: {
              __typename: 'ImageBlock',
              id: 'logoImageBlockId',
              src: 'https://example.com/logo.png',
              alt: 'Logo',
              parentBlockId: null,
              parentOrder: null,
              height: 10,
              width: 10,
              blurhash: 'blurhash',
              scale: 1,
              focalLeft: 50,
              focalTop: 50,
              customizable: null
            }
          }
        }}
      >
        <StepHeader />
      </JourneyProvider>
    )

    expect(screen.getByText('Journey display title')).toBeInTheDocument()
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      'https://example.com/logo.png'
    )
    expect(screen.getByTestId('StepHeaderMenu')).toBeInTheDocument()
  })

  it('should render information icon when menu button icon is null', () => {
    render(
      <JourneyProvider
        value={{
          journey: { ...defaultJourney, menuButtonIcon: null }
        }}
      >
        <StepHeader />
      </JourneyProvider>
    )
    expect(screen.getByTestId('InformationButton')).toBeInTheDocument()
  })
})

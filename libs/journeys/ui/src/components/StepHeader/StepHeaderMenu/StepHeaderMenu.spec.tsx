import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextRouter, useRouter } from 'next/router'
import { type MockedFunction } from 'vitest'

import { JourneyMenuButtonIcon } from '../../../../__generated__/globalTypes'
import { JourneyProvider } from '../../../libs/JourneyProvider'
import { defaultJourney } from '../../TemplateView/data'

import { StepHeaderMenu } from './StepHeaderMenu'

const menuStep = {
  id: 'menuStep.id',
  __typename: 'StepBlock' as const,
  parentBlockId: null,
  parentOrder: 1,
  locked: true,
  nextBlockId: null,
  slug: 'menu',
  children: []
}

vi.mock('next/router', () => ({
  __esModule: true,
  useRouter: vi.fn(() => ({
    query: { stepSlug: 'menu' },
    push: vi.fn(),
    back: vi.fn()
  }))
}))

const mockedUseRouter = useRouter as MockedFunction<typeof useRouter>

describe('StepHeaderMenu', () => {
  describe('Journey', () => {
    it('should not render menu icon when icon is null', () => {
      const journey = {
        ...defaultJourney,
        menuButtonIcon: null
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'default' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      expect(screen.queryByTestId('Menu1Icon')).not.toBeInTheDocument()
    })

    it('should render menu icon', () => {
      mockedUseRouter.mockReturnValueOnce({
        query: { stepSlug: 'step.id' }
      } as unknown as NextRouter)

      const journey = {
        ...defaultJourney,
        menuButtonIcon: JourneyMenuButtonIcon.home3,
        menuStepBlock: menuStep
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'default' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      const button = screen.getByRole('button', { name: 'Open menu' })

      expect(button).toBeInTheDocument()
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(within(button).getByTestId('Home3Icon')).toBeInTheDocument()
    })

    it('should render close icon for menu card', () => {
      const journey = {
        ...defaultJourney,
        menuStepBlock: menuStep,
        menuButtonIcon: JourneyMenuButtonIcon.home3,
        blocks: [menuStep]
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'default' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      expect(screen.getByTestId('X2Icon')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    })

    it('should navigate to menu card when clicked', () => {
      const push = vi.fn()

      mockedUseRouter.mockReturnValueOnce({
        query: { stepSlug: 'step.id' },
        push
      } as unknown as NextRouter)

      const journey = {
        ...defaultJourney,
        menuStepBlock: menuStep,
        menuButtonIcon: JourneyMenuButtonIcon.home3
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'default' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      fireEvent.click(screen.getByRole('button'))

      expect(push).toHaveBeenCalledWith('/default/menu')
    })

    it('should navigate back when close button is clicked', () => {
      const back = vi.fn()

      mockedUseRouter.mockReturnValueOnce({
        query: { stepSlug: 'menu' },
        back
      } as unknown as NextRouter)

      const journey = {
        ...defaultJourney,
        menuStepBlock: menuStep,
        menuButtonIcon: JourneyMenuButtonIcon.home3,
        blocks: [menuStep]
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'default' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      fireEvent.click(screen.getByRole('button'))

      expect(back).toHaveBeenCalled()
    })
  })

  describe('Admin', () => {
    it('should render placeholder', () => {
      const journey = {
        ...defaultJourney,
        menuButtonIcon: null
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      expect(screen.getByTestId('Menu1Icon')).toBeInTheDocument()
    })

    it('should render menu icon', () => {
      const journey = {
        ...defaultJourney,
        menuButtonIcon: JourneyMenuButtonIcon.home3
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      expect(screen.queryByRole('button')).not.toBeInTheDocument()
      expect(screen.getByTestId('Home3Icon')).toBeInTheDocument()
    })

    it('should not navigate when clicked', () => {
      const journey = {
        ...defaultJourney,
        menuButtonIcon: JourneyMenuButtonIcon.home3
      }

      render(
        <JourneyProvider value={{ journey, renderMode: 'admin' }}>
          <StepHeaderMenu />
        </JourneyProvider>
      )

      expect(screen.getByTestId('Home3Icon')).toBeInTheDocument()
    })
  })
})

import { MockedProvider } from '@apollo/client/testing/react'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import React from 'react'

import { TreeBlock } from '@core/journeys/ui/block'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'

import { CardsPreview } from './CardsPreview'

function buildSteps(count: number): Array<TreeBlock<any>> {
  return Array.from({ length: count }, (_, i) => ({
    id: `step-${i}`,
    __typename: 'StepBlock',
    parentBlockId: null,
    parentOrder: i,
    children: [
      {
        id: `card-${i}`,
        __typename: 'CardBlock',
        parentBlockId: `step-${i}`,
        parentOrder: 0,
        themeName: 'base',
        themeMode: 'dark',
        children: [],
        showAssistant: null,
        expandChatByDefault: null
      } as unknown as TreeBlock<any>
    ]
  })) as Array<TreeBlock<any>>
}

describe('CardsPreview', () => {
  it('renders website logos statically inside customization thumbnail frames', async () => {
    const { container } = render(
      <MockedProvider>
        <JourneyProvider
          value={{
            renderMode: 'customize',
            journey: {
              ...defaultJourney,
              website: true,
              logoImageBlock: {
                __typename: 'ImageBlock',
                id: 'logoImageBlockId',
                src: 'https://example.com/logo.png',
                alt: 'Template logo',
                parentBlockId: null,
                parentOrder: null,
                height: 300,
                width: 300,
                blurhash: '',
                scale: 100,
                focalLeft: 50,
                focalTop: 50,
                customizable: null
              }
            }
          }}
        >
          <CardsPreview steps={buildSteps(2)} />
        </JourneyProvider>
      </MockedProvider>
    )

    const frames = container.querySelectorAll('iframe')
    expect(frames).toHaveLength(2)
    for (const frame of frames) {
      const thumbnail = within(frame.contentDocument!.body)
      await waitFor(() =>
        expect(
          thumbnail.getByRole('img', { name: 'Template logo' })
        ).toBeInTheDocument()
      )
      expect(
        thumbnail.queryByRole('button', { name: 'Home' })
      ).not.toBeInTheDocument()
      expect(
        thumbnail
          .getByRole('img', { name: 'Template logo' })
          .closest('button, a[href], [tabindex]')
      ).toBeNull()
    }
  })

  it('should render cards', () => {
    const steps = buildSteps(3)
    render(
      <JourneyProvider value={{ journey: defaultJourney, renderMode: 'admin' }}>
        <CardsPreview steps={steps} />
      </JourneyProvider>
    )
    expect(screen.getAllByTestId('CardsSwiperSlide')).toHaveLength(3)
    expect(screen.getAllByTestId('CardsPreviewItem')).toHaveLength(3)
    expect(screen.queryByTestId('CardsRemainingSlide')).toBeNull()
  })

  it('should render overflow card with correct remaining count', () => {
    const steps = buildSteps(10)
    render(
      <JourneyProvider value={{ journey: defaultJourney, renderMode: 'admin' }}>
        <CardsPreview steps={steps} />
      </JourneyProvider>
    )
    // Renders first 7 slides + remaining slide
    expect(screen.getAllByTestId('CardsSwiperSlide')).toHaveLength(7)
    expect(screen.getByTestId('CardsRemainingSlide')).toBeInTheDocument()
    expect(screen.getByText('3 more cards')).toBeInTheDocument()
  })

  it('should render loading skeleton when steps are empty', () => {
    render(
      <JourneyProvider value={{ journey: defaultJourney, renderMode: 'admin' }}>
        <CardsPreview steps={[]} />
      </JourneyProvider>
    )
    expect(screen.getByTestId('CardsPreviewPlaceholder')).toBeInTheDocument()
    expect(screen.getByTestId('CardsPreviewSkeleton')).toBeInTheDocument()
    expect(screen.queryByTestId('CardsSwiperSlide')).toBeNull()
  })

  it('should call onCardClick with the step when a card is clicked', () => {
    const steps = buildSteps(3)
    const handleCardClick = vi.fn()
    render(
      <JourneyProvider value={{ journey: defaultJourney, renderMode: 'admin' }}>
        <CardsPreview steps={steps} onCardClick={handleCardClick} />
      </JourneyProvider>
    )
    const cards = screen.getAllByTestId('CardsPreviewItem')
    fireEvent.click(cards[0])
    expect(handleCardClick).toHaveBeenCalledTimes(1)
    expect(handleCardClick).toHaveBeenCalledWith(steps[0])
  })

  it('should render cards with steps prop passed to each item', () => {
    const steps = buildSteps(3)
    render(
      <JourneyProvider value={{ journey: defaultJourney, renderMode: 'admin' }}>
        <CardsPreview steps={steps} />
      </JourneyProvider>
    )
    expect(screen.getAllByTestId('CardsPreviewItem')).toHaveLength(3)
  })
})

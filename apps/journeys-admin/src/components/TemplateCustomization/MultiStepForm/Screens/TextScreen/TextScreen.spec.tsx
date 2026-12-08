import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'

import type {
  JourneyCustomizationFieldUpdate,
  JourneyCustomizationFieldUpdateVariables
} from '../../../../../../__generated__/JourneyCustomizationFieldUpdate'
import { JourneyFields } from '../../../../../../__generated__/JourneyFields'

import { JOURNEY_CUSTOMIZATION_FIELD_UPDATE, TextScreen } from './TextScreen'

describe('TextScreen', () => {
  const baseJourney = {
    ...defaultJourney,
    journeyCustomizationDescription:
      'Hello {{ firstName: John }} and {{ lastName: Doe }}!',
    journeyCustomizationFields: [
      {
        id: '1',
        key: 'firstName',
        value: 'John',
        __typename: 'JourneyCustomizationField'
      },
      {
        id: '2',
        key: 'lastName',
        value: 'Doe',
        __typename: 'JourneyCustomizationField'
      }
    ]
  } as unknown as JourneyFields

  it('renders editable tokens with initial values', () => {
    render(
      <MockedProvider>
        <JourneyProvider value={{ journey: baseJourney, renderMode: 'admin' }}>
          <TextScreen handleNext={vi.fn()} />
        </JourneyProvider>
      </MockedProvider>
    )

    expect(screen.getByText('Hello')).toBeInTheDocument()
    expect(screen.getByText('John')).toBeInTheDocument()
    expect(screen.getByText('Doe')).toBeInTheDocument()
  })

  it('updates value on blur and on Tab/Enter', () => {
    render(
      <MockedProvider>
        <JourneyProvider value={{ journey: baseJourney, renderMode: 'admin' }}>
          <TextScreen handleNext={vi.fn()} />
        </JourneyProvider>
      </MockedProvider>
    )

    const firstEditable = screen.getAllByText('John')[0]
    fireEvent.focus(firstEditable)
    firstEditable.textContent = 'Jane'
    fireEvent.blur(firstEditable)
    expect(screen.getAllByText('Jane')[0]).toBeInTheDocument()

    const lastEditable = screen.getAllByText('Doe')[0]
    fireEvent.focus(lastEditable)
    lastEditable.textContent = 'Roe'
    fireEvent.keyDown(lastEditable, { key: 'Enter' })
    expect(screen.getAllByText('Roe')[0]).toBeInTheDocument()
  })

  describe('clearing a chip', () => {
    const bibleStudyJourney = {
      ...defaultJourney,
      journeyCustomizationDescription:
        'Gathers at {{ time: 9:00 }} on {{ day: April 5th }} with {{ host: Pastor }}.',
      journeyCustomizationFields: [
        {
          id: '1',
          journeyId: defaultJourney.id,
          key: 'time',
          value: '9:00',
          defaultValue: '9:00',
          __typename: 'JourneyCustomizationField'
        },
        {
          id: '2',
          journeyId: defaultJourney.id,
          key: 'day',
          value: 'April 5th',
          defaultValue: 'April 5th',
          __typename: 'JourneyCustomizationField'
        },
        {
          id: '3',
          journeyId: defaultJourney.id,
          key: 'host',
          value: null,
          defaultValue: 'Pastor',
          __typename: 'JourneyCustomizationField'
        }
      ]
    } as unknown as JourneyFields

    function renderBibleStudy(): void {
      render(
        <MockedProvider>
          <JourneyProvider
            value={{ journey: bibleStudyJourney, renderMode: 'admin' }}
          >
            <TextScreen handleNext={vi.fn()} />
          </JourneyProvider>
        </MockedProvider>
      )
    }

    it('shows the original value again after clearing and blurring', () => {
      renderBibleStudy()

      const chip = screen.getByText('9:00')
      chip.focus()
      chip.textContent = ''
      fireEvent.blur(chip)

      expect(chip).toHaveTextContent('9:00')
    })

    it('shows the original value again after clearing and pressing Enter', () => {
      renderBibleStudy()

      const chip = screen.getByText('9:00')
      chip.focus()
      chip.textContent = ''
      fireEvent.keyDown(chip, { key: 'Enter' })

      expect(chip).toHaveTextContent('9:00')
      expect(screen.getByText('April 5th')).toHaveFocus()
    })

    it('shows the original value again after clearing and pressing Tab', () => {
      renderBibleStudy()

      const chip = screen.getByText('9:00')
      chip.focus()
      chip.textContent = ''
      fireEvent.keyDown(chip, { key: 'Tab' })

      expect(chip).toHaveTextContent('9:00')
      expect(screen.getByText('April 5th')).toHaveFocus()
    })

    it('reverts a whitespace-only chip the same way', () => {
      renderBibleStudy()

      const chip = screen.getByText('9:00')
      chip.focus()
      chip.textContent = '   '
      fireEvent.blur(chip)

      expect(chip).toHaveTextContent('9:00')
    })

    it('shows the default value when the field has no value of its own', () => {
      renderBibleStudy()

      const chip = screen.getByText('Pastor')
      chip.focus()
      chip.textContent = ''
      fireEvent.blur(chip)

      expect(chip).toHaveTextContent('Pastor')
    })

    it.each(['Enter', 'Tab'])(
      'keeps the stored value when a cleared chip is committed with %s',
      async (key) => {
        const handleNext = vi.fn().mockResolvedValue(undefined)
        // What a double commit would send: the repainted default saved as the
        // host's own value.
        const fallbackSaved: MockLink.MockedResponse<
          JourneyCustomizationFieldUpdate,
          JourneyCustomizationFieldUpdateVariables
        > = {
          request: {
            query: JOURNEY_CUSTOMIZATION_FIELD_UPDATE,
            variables: {
              journeyId: bibleStudyJourney.id,
              input: [
                { id: '1', key: 'time', value: '9:00' },
                { id: '2', key: 'day', value: 'April 5th' },
                { id: '3', key: 'host', value: 'Pastor' }
              ]
            }
          },
          result: vi.fn(() => ({
            data: { journeyCustomizationFieldUserUpdate: [] }
          })) as MockLink.MockedResponse<
            JourneyCustomizationFieldUpdate,
            JourneyCustomizationFieldUpdateVariables
          >['result']
        }

        render(
          <MockedProvider mocks={[fallbackSaved]}>
            <JourneyProvider
              value={{ journey: bibleStudyJourney, renderMode: 'admin' }}
            >
              <TextScreen handleNext={handleNext} />
            </JourneyProvider>
          </MockedProvider>
        )

        const chip = screen.getByText('Pastor')
        chip.focus()
        chip.textContent = ''
        fireEvent.keyDown(chip, { key })

        expect(chip).toHaveTextContent('Pastor')

        fireEvent.click(screen.getByTestId('CustomizeFlowNextButton'))

        await waitFor(() => expect(handleNext).toHaveBeenCalled())
        expect(fallbackSaved.result).not.toHaveBeenCalled()
      }
    )

    it('moves focus back to the previous chip on Shift+Tab', () => {
      renderBibleStudy()

      const chip = screen.getByText('April 5th')
      chip.focus()
      fireEvent.keyDown(chip, { key: 'Tab', shiftKey: true })

      expect(screen.getByText('9:00')).toHaveFocus()
    })

    it('shows the original value after typing, blurring, then clearing', () => {
      renderBibleStudy()

      const chip = screen.getByText('9:00')
      chip.focus()
      chip.textContent = '10:30'
      fireEvent.blur(chip)
      expect(chip).toHaveTextContent('10:30')

      chip.focus()
      chip.textContent = ''
      fireEvent.blur(chip)

      expect(chip).toHaveTextContent('9:00')
    })
  })

  it('submits only when values changed and calls handleNext', async () => {
    const handleNext = vi.fn().mockResolvedValue(undefined)
    const journeyCustomizationFieldUpdate: MockLink.MockedResponse<
      JourneyCustomizationFieldUpdate,
      JourneyCustomizationFieldUpdateVariables
    > = {
      request: {
        query: JOURNEY_CUSTOMIZATION_FIELD_UPDATE,
        variables: {
          journeyId: baseJourney.id,
          input: [
            { id: '1', key: 'firstName', value: 'Jane' },
            { id: '2', key: 'lastName', value: 'Roe' }
          ]
        }
      },
      result: vi.fn(() => ({
        data: {
          journeyCustomizationFieldUserUpdate: [
            {
              id: '1',
              key: 'firstName',
              value: 'Jane',
              __typename: 'JourneyCustomizationField'
            },
            {
              id: '2',
              key: 'lastName',
              value: 'Roe',
              __typename: 'JourneyCustomizationField'
            }
          ]
        }
      })) as MockLink.MockedResponse<
        JourneyCustomizationFieldUpdate,
        JourneyCustomizationFieldUpdateVariables
      >['result']
    }

    render(
      <MockedProvider mocks={[journeyCustomizationFieldUpdate]}>
        <JourneyProvider value={{ journey: baseJourney, renderMode: 'admin' }}>
          <TextScreen handleNext={handleNext} />
        </JourneyProvider>
      </MockedProvider>
    )

    const [firstEditable, lastEditable] = [
      screen.getAllByText('John')[0],
      screen.getAllByText('Doe')[0]
    ]
    fireEvent.focus(firstEditable)
    firstEditable.textContent = 'Jane'
    fireEvent.blur(firstEditable)
    fireEvent.focus(lastEditable)
    lastEditable.textContent = 'Roe'
    fireEvent.blur(lastEditable)
    fireEvent.click(screen.getByTestId('CustomizeFlowNextButton'))

    // handleNext should be called after mutation resolves
    // We won't await network; just assert it eventually gets called by Mutation
    await waitFor(() =>
      expect(journeyCustomizationFieldUpdate.result).toHaveBeenCalled()
    )
  })

  it('should show loading state on the Next button after clicking', () => {
    const handleNext = vi.fn().mockResolvedValue(undefined)
    render(
      <MockedProvider>
        <JourneyProvider value={{ journey: baseJourney, renderMode: 'admin' }}>
          <TextScreen handleNext={handleNext} />
        </JourneyProvider>
      </MockedProvider>
    )

    const nextButton = screen.getByTestId('CustomizeFlowNextButton')
    expect(nextButton).not.toBeDisabled()

    fireEvent.click(nextButton)

    expect(nextButton).toBeDisabled()
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
  })

  it('does not submit when no changes and still calls handleNext', () => {
    const handleNext = vi.fn().mockResolvedValue(undefined)
    render(
      <MockedProvider>
        <JourneyProvider value={{ journey: baseJourney, renderMode: 'admin' }}>
          <TextScreen handleNext={handleNext} />
        </JourneyProvider>
      </MockedProvider>
    )
    fireEvent.click(screen.getByTestId('CustomizeFlowNextButton'))
    expect(handleNext).toHaveBeenCalled()
  })
})

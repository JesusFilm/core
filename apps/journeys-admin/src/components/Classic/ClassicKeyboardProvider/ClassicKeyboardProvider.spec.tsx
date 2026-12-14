import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import {
  CLASSIC_KEYBOARD_BLUR_DELAY,
  ClassicKeyboardProvider,
  useClassicKeyboard
} from './ClassicKeyboardProvider'

function KeyboardState(): ReactElement {
  const { keyboardOpen } = useClassicKeyboard()
  return <div data-testid="state">{keyboardOpen ? 'open' : 'closed'}</div>
}

describe('ClassicKeyboardProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    render(
      <ClassicKeyboardProvider>
        <textarea data-testid="first" />
        <input data-testid="second" />
        <input type="checkbox" data-testid="checkbox" />
        <KeyboardState />
      </ClassicKeyboardProvider>
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens when a text field is focused', () => {
    expect(screen.getByTestId('state')).toHaveTextContent('closed')

    fireEvent.focus(screen.getByTestId('first'))

    expect(screen.getByTestId('state')).toHaveTextContent('open')
  })

  it('closes shortly after the field loses focus', () => {
    fireEvent.focus(screen.getByTestId('first'))
    fireEvent.blur(screen.getByTestId('first'))
    expect(screen.getByTestId('state')).toHaveTextContent('open')

    act(() => {
      vi.advanceTimersByTime(CLASSIC_KEYBOARD_BLUR_DELAY)
    })

    expect(screen.getByTestId('state')).toHaveTextContent('closed')
  })

  it('stays open when focus moves from one field to the next', () => {
    fireEvent.focus(screen.getByTestId('first'))
    fireEvent.blur(screen.getByTestId('first'))
    fireEvent.focus(screen.getByTestId('second'))

    act(() => {
      vi.advanceTimersByTime(CLASSIC_KEYBOARD_BLUR_DELAY)
    })

    expect(screen.getByTestId('state')).toHaveTextContent('open')
  })

  it('ignores controls that do not bring up the keyboard', () => {
    fireEvent.focus(screen.getByTestId('checkbox'))

    expect(screen.getByTestId('state')).toHaveTextContent('closed')
  })
})

import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'

import {
  CLASSIC_KEYBOARD_BLUR_DELAY,
  CLASSIC_KEYBOARD_CHECK_INTERVAL,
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

  it('closes when the focused field is removed without a blur', () => {
    const field = screen.getByTestId('first')
    act(() => field.focus())
    expect(screen.getByTestId('state')).toHaveTextContent('open')

    field.remove()
    act(() => {
      vi.advanceTimersByTime(CLASSIC_KEYBOARD_CHECK_INTERVAL)
    })

    expect(screen.getByTestId('state')).toHaveTextContent('closed')
  })

  it('blurs the field when the keyboard is put away with it still focused', () => {
    const originalViewport = window.visualViewport
    const viewport = Object.assign(new EventTarget(), { height: 664 })
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport
    })
    const field = screen.getByTestId('first')
    act(() => field.focus())

    // keyboard up, then down again
    viewport.height = 360
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(field).toHaveFocus()
    viewport.height = 664
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(CLASSIC_KEYBOARD_BLUR_DELAY)
    })

    expect(field).not.toHaveFocus()
    expect(screen.getByTestId('state')).toHaveTextContent('closed')
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: originalViewport
    })
  })
})

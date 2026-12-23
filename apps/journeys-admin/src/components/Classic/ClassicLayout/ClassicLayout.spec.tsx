import { act, fireEvent, render, screen } from '@testing-library/react'

import { ClassicKeyboardProvider } from '../ClassicKeyboardProvider'

import { ClassicLayout } from './ClassicLayout'

describe('ClassicLayout', () => {
  const originalViewport = window.visualViewport
  let viewport: EventTarget & { offsetTop: number; height: number }

  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 664 })
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport
    })
  })

  afterEach(() => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: originalViewport
    })
  })

  function renderLayout(): void {
    render(
      <ClassicKeyboardProvider>
        <ClassicLayout>
          <textarea data-testid="field" />
        </ClassicLayout>
      </ClassicKeyboardProvider>
    )
  }

  it('is the height of the screen while the keyboard is closed', () => {
    renderLayout()

    const layout = screen.getByTestId('ClassicEditor')
    expect(layout).toHaveStyle({ height: '100svh' })
    expect(layout.style.transform).toBe('')
  })

  it('locks to the visible area while the keyboard is open', () => {
    renderLayout()

    fireEvent.focus(screen.getByTestId('field'))
    viewport.height = 360
    viewport.offsetTop = 120
    act(() => {
      viewport.dispatchEvent(new Event('resize'))
    })

    const layout = screen.getByTestId('ClassicEditor')
    expect(layout).toHaveStyle({ height: '360px' })
    expect(layout.style.transform).toBe('translateY(120px)')
  })
})

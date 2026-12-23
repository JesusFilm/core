import { render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { isIOSTouchScreen } from '@core/shared/ui/deviceUtils'

import { ClassicViewport } from './ClassicViewport'

vi.mock('@core/shared/ui/deviceUtils', () => ({
  isIOSTouchScreen: vi.fn()
}))

vi.mock('next/head', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) =>
    createPortal(children, document.head)
}))

const mockIsIOSTouchScreen = vi.mocked(isIOSTouchScreen)

describe('ClassicViewport', () => {
  it('stops the page zooming past its normal size on iOS', async () => {
    mockIsIOSTouchScreen.mockReturnValue(true)

    render(<ClassicViewport />)

    await waitFor(() =>
      expect(
        document.head.querySelector('meta[name="viewport"]')
      ).toHaveAttribute(
        'content',
        'minimum-scale=1, maximum-scale=1, initial-scale=1, width=device-width'
      )
    )
  })

  it('leaves the viewport alone on other devices', () => {
    mockIsIOSTouchScreen.mockReturnValue(false)

    render(<ClassicViewport />)

    expect(document.head.querySelector('meta[name="viewport"]')).toBeNull()
  })
})

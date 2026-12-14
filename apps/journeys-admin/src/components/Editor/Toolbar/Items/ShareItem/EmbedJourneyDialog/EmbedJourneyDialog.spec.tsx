import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'

import { EmbedJourneyDialog } from './EmbedJourneyDialog'

vi.mock('@mui/material/useMediaQuery', () => ({
  __esModule: true,
  default: () => true
}))

describe('embedJourneyDialog', () => {
  const onClose = vi.fn()

  it('closes the modal on cancel click', () => {
    const { getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <EmbedJourneyDialog open onClose={onClose} />
        </SnackbarProvider>
      </MockedProvider>
    )
    fireEvent.click(getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('should have the terms and conditions link', () => {
    const { getByText } = render(
      <MockedProvider>
        <SnackbarProvider>
          <EmbedJourneyDialog open onClose={onClose} />
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(getByText('Terms of agreement').closest('a')).toHaveAttribute(
      'href',
      'https://www.cru.org/us/en/about/terms-of-use.html'
    )
  })

  describe('copies embed code', () => {
    const originalEnv = process.env

    beforeEach(() => {
      Object.assign(navigator, {
        clipboard: {
          writeText: vi.fn()
        }
      })
      process.env = {
        ...originalEnv,
        NEXT_PUBLIC_JOURNEYS_URL: 'http://localhost:4100'
      }
    })

    afterEach(() => {
      vi.resetAllMocks()
      Object.assign(navigator, { ...global.navigator })
      process.env = originalEnv
    })

    it('should copy the embed code from the modal', async () => {
      const embedCode = `<iframe src="${process.env.NEXT_PUBLIC_JOURNEYS_URL}/embed/undefined" style="border: 0; width: 360px; height: 640px;" allow="fullscreen; autoplay; web-share; clipboard-write" allowfullscreen></iframe>`
      const { getByText, getByRole } = render(
        <MockedProvider>
          <SnackbarProvider>
            <EmbedJourneyDialog open onClose={onClose} />
          </SnackbarProvider>
        </MockedProvider>
      )
      expect(getByRole('textbox')).toHaveValue(embedCode)
      fireEvent.click(getByRole('button', { name: 'Copy Code' }))
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(embedCode)
      await waitFor(() => expect(getByText('Code Copied')).toBeInTheDocument())
    })
  })
})

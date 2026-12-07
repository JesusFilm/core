import { act, fireEvent, render, waitFor, within } from '@testing-library/react'
import { sendPasswordResetEmail } from 'firebase/auth'
import { type MockedFunction } from 'vitest'

import { PasswordResetPage } from './PasswordResetPage'

vi.mock('firebase/auth', () => ({
  sendPasswordResetEmail: vi.fn()
}))

vi.mock('../../../libs/auth', () => ({
  getFirebaseAuth: vi.fn(() => ({ currentUser: null }))
}))

describe('PasswordResetPage', () => {
  const mockSetActivePage = vi.fn()

  it('should render elements with default user email', () => {
    const { getByText, getByRole } = render(
      <PasswordResetPage
        userEmail="test@example.com"
        setActivePage={mockSetActivePage}
      />
    )

    expect(getByText('Reset Password')).toBeInTheDocument()
    expect(
      getByText(
        'Get instructions sent to this email that explain how to reset your password.'
      )
    ).toBeInTheDocument()
    expect(getByRole('textbox')).toHaveValue('test@example.com')
  })

  it('should trigger cancel button click', () => {
    const { getByRole } = render(
      <PasswordResetPage
        userEmail="test@example.com"
        setActivePage={mockSetActivePage}
      />
    )
    fireEvent.click(getByRole('button', { name: 'Cancel' }))
    expect(mockSetActivePage).toHaveBeenCalledWith('password')
  })

  it('should trigger send button click', async () => {
    const mockSendPasswordResetEmail = sendPasswordResetEmail as MockedFunction<
      typeof sendPasswordResetEmail
    >

    const { getByRole } = render(
      <PasswordResetPage
        userEmail="test@example.com"
        setActivePage={mockSetActivePage}
      />
    )
    fireEvent.click(getByRole('button', { name: 'Send' }))

    await waitFor(() => {
      expect(mockSendPasswordResetEmail).toHaveBeenCalled()
    })
  })

  it('should show a loader on send while the reset email is sending', async () => {
    const mockSendPasswordResetEmail = sendPasswordResetEmail as MockedFunction<
      typeof sendPasswordResetEmail
    >
    let resolveSend: () => void = () => undefined
    mockSendPasswordResetEmail.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSend = resolve
      })
    )
    const setActivePage = vi.fn()

    const { getByRole } = render(
      <PasswordResetPage
        userEmail="test@example.com"
        setUserEmail={vi.fn()}
        setActivePage={setActivePage}
      />
    )
    const button = getByRole('button', { name: 'Send' })
    fireEvent.click(button)

    await waitFor(() =>
      expect(within(button).getByRole('progressbar')).toBeInTheDocument()
    )
    expect(button).toBeDisabled()

    await act(async () => resolveSend())

    await waitFor(() =>
      expect(within(button).queryByRole('progressbar')).not.toBeInTheDocument()
    )
    expect(setActivePage).toHaveBeenCalledWith('reset')
  })
})

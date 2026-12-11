import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react'
import { fetchSignInMethodsForEmail } from 'firebase/auth'
import { type MockedFunction } from 'vitest'

import { HomePage } from './HomePage'

vi.mock('firebase/auth', () => ({
  fetchSignInMethodsForEmail: vi.fn()
}))

vi.mock('../../../libs/auth', () => ({
  getFirebaseAuth: vi.fn(() => ({ currentUser: null })),
  login: vi.fn(),
  loginWithCredential: vi.fn()
}))

describe('Home', () => {
  it('should render home page', () => {
    const { getByRole } = render(
      <MockedProvider>
        <HomePage />
      </MockedProvider>
    )
    expect(getByRole('tab', { name: 'New account' })).toHaveTextContent(
      'New account'
    )
  })

  it('should render google and okta login buttons', () => {
    const { getByRole } = render(
      <MockedProvider>
        <HomePage />
      </MockedProvider>
    )
    expect(
      getByRole('button', { name: 'Continue with Google' })
    ).toBeInTheDocument()
    expect(
      getByRole('button', { name: 'Continue with Okta' })
    ).toBeInTheDocument()
  })

  it('should require user to enter an email', async () => {
    const { getByRole, getByText } = render(
      <MockedProvider>
        <HomePage />
      </MockedProvider>
    )

    fireEvent.click(getByRole('button', { name: 'Continue with email' }))
    await waitFor(() =>
      expect(getByText('Please enter your email address')).toBeInTheDocument()
    )
    expect(getByRole('button', { name: 'Continue with email' })).toBeDisabled()
  })

  it('should validate user email', async () => {
    const { getByRole, getByText } = render(
      <MockedProvider>
        <HomePage />
      </MockedProvider>
    )

    fireEvent.change(getByRole('textbox'), {
      target: { value: 'Invalid Email Address' }
    })
    fireEvent.blur(getByRole('textbox'))
    await waitFor(() =>
      expect(
        getByText('Please enter a valid email address')
      ).toBeInTheDocument()
    )
    expect(getByRole('button', { name: 'Continue with email' })).toBeDisabled()
  })

  it('should disable email sign in button on invalid click', async () => {
    const { getByRole } = render(
      <MockedProvider>
        <HomePage />
      </MockedProvider>
    )

    const signInButton = getByRole('button', { name: 'Continue with email' })
    expect(signInButton).not.toBeDisabled()
    fireEvent.click(signInButton)

    expect(signInButton).toBeDisabled()
  })

  it('should start signing in when valid email entered', async () => {
    const mockFetchSignInMethodsForEmail =
      fetchSignInMethodsForEmail as MockedFunction<
        typeof fetchSignInMethodsForEmail
      >

    const { getByRole } = render(
      <MockedProvider>
        <HomePage />
      </MockedProvider>
    )

    fireEvent.change(getByRole('textbox'), {
      target: { value: 'example@example.com' }
    })
    fireEvent.click(getByRole('button', { name: 'Continue with email' }))
    await waitFor(() =>
      expect(mockFetchSignInMethodsForEmail).toHaveBeenCalled()
    )
  })

  it('should show a loader on continue with email while checking the email', async () => {
    const mockFetchSignInMethodsForEmail =
      fetchSignInMethodsForEmail as MockedFunction<
        typeof fetchSignInMethodsForEmail
      >
    let resolveFetch: (methods: string[]) => void = () => undefined
    mockFetchSignInMethodsForEmail.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )
    const setActivePage = vi.fn()

    const { getByRole } = render(
      <MockedProvider>
        <HomePage setActivePage={setActivePage} />
      </MockedProvider>
    )

    fireEvent.change(getByRole('textbox'), {
      target: { value: 'example@example.com' }
    })
    const button = getByRole('button', { name: 'Continue with email' })
    fireEvent.click(button)

    await waitFor(() =>
      expect(within(button).getByRole('progressbar')).toBeInTheDocument()
    )
    expect(button).toBeDisabled()

    await act(async () => resolveFetch([]))

    await waitFor(() =>
      expect(within(button).queryByRole('progressbar')).not.toBeInTheDocument()
    )
    expect(setActivePage).toHaveBeenCalledWith('register')
  })
})

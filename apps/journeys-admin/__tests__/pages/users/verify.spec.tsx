import { gql } from '@apollo/client'
import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type DocumentNode, GraphQLError } from 'graphql'
import { type GetServerSidePropsContext } from 'next'
import { type Mock, vi } from 'vitest'

import VerifyPage, { getServerSideProps } from '../../../pages/users/verify'
import { CREATE_VERIFICATION_REQUEST } from '../../../src/components/EmailVerification/EmailVerification'
import { initAndAuthApp } from '../../../src/libs/initAndAuthApp'

vi.mock('../../../src/libs/auth/getAuthTokens', () => ({
  getAuthTokens: vi.fn().mockResolvedValue({}),
  redirectToApp: vi.fn(),
  redirectToLogin: vi.fn(),
  toUser: vi.fn().mockReturnValue({ id: 'userId', email: 'user@email.com' })
}))

vi.mock('../../../src/libs/initAndAuthApp', () => ({
  initAndAuthApp: vi.fn()
}))

vi.mock('../../../src/libs/useRedirectNewAccount', () => ({
  useHandleNewAccountRedirect: vi.fn()
}))

vi.mock('next/router', () => ({
  useRouter: vi.fn().mockReturnValue({
    query: {},
    push: vi.fn(),
    events: { on: vi.fn(), off: vi.fn() }
  })
}))

const VALIDATE_EMAIL = gql`
  mutation ValidateEmail($email: String!, $token: String!) {
    validateEmail(email: $email, token: $token) {
      id
      emailVerified
    }
  }
`

describe('users/verify', () => {
  describe('getServerSideProps', () => {
    const mutate = vi.fn()
    const query = vi.fn()

    const context = {
      query: { email: 'user@email.com', token: '123456', redirect: '/teams' }
    } as unknown as GetServerSidePropsContext

    const termsRedirect = {
      redirect: {
        destination: '/users/terms-and-conditions?redirect=%2Fteams',
        permanent: false
      }
    }

    function me(email: string, emailVerified: boolean): object {
      return {
        data: { me: { __typename: 'AuthenticatedUser', email, emailVerified } }
      }
    }

    beforeEach(() => {
      vi.clearAllMocks()
      ;(initAndAuthApp as Mock).mockResolvedValue({
        translations: {},
        apolloClient: { mutate, query, cache: { extract: () => ({}) } }
      })
    })

    it('should redirect when the link confirms the email', async () => {
      mutate.mockResolvedValue({})

      expect(await getServerSideProps(context)).toEqual(termsRedirect)
      expect(query).not.toHaveBeenCalled()
    })

    it('should redirect when the link was already used', async () => {
      mutate.mockRejectedValue(new Error('Invalid token'))
      query.mockResolvedValue(me('User@email.com', true))

      expect(await getServerSideProps(context)).toEqual(termsRedirect)
    })

    it.each([
      ['the email is not verified', me('user@email.com', false)],
      ['another account is signed in', me('other@email.com', true)]
    ])('should show the page when %s', async (_name, result) => {
      mutate.mockRejectedValue(new Error('Invalid token'))
      query.mockResolvedValue(result)

      expect(await getServerSideProps(context)).toMatchObject({
        props: { email: 'user@email.com', token: '123456' }
      })
    })

    it('should show the page when the account cannot be loaded', async () => {
      mutate.mockRejectedValue(new Error('Invalid token'))
      query.mockRejectedValue(new Error('unavailable'))

      expect(await getServerSideProps(context)).toMatchObject({
        props: { email: 'user@email.com', token: '123456' }
      })
    })
  })

  describe('page', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    function renderPage(
      query: DocumentNode,
      variables: Record<string, unknown>,
      message: string,
      retryData?: Record<string, unknown>
    ): void {
      render(
        <MockedProvider
          mocks={[
            {
              request: { query, variables },
              result: { errors: [new GraphQLError(message)] }
            },
            { request: { query, variables }, result: { data: retryData } }
          ]}
        >
          <VerifyPage token="123456" />
        </MockedProvider>
      )
    }

    it('should show an error when another email cannot be sent', async () => {
      renderPage(
        CREATE_VERIFICATION_REQUEST,
        { input: {} },
        'Too many verification emails'
      )
      const button = screen.getByRole('button', {
        name: 'Resend Validation Email'
      })
      fireEvent.click(button)

      await waitFor(() =>
        expect(
          screen.getByText('Too many verification emails')
        ).toBeInTheDocument()
      )
      await waitFor(() => expect(button).toBeDisabled())
      act(() => {
        vi.advanceTimersByTime(30000)
      })
      expect(button).toBeEnabled()
    })

    it('should clear the error when another email is sent', async () => {
      renderPage(
        CREATE_VERIFICATION_REQUEST,
        { input: {} },
        'Too many verification emails',
        { createVerificationRequest: true }
      )
      const button = screen.getByRole('button', {
        name: 'Resend Validation Email'
      })
      fireEvent.click(button)
      await waitFor(() =>
        expect(
          screen.getByText('Too many verification emails')
        ).toBeInTheDocument()
      )
      await waitFor(() => expect(button).toBeDisabled())
      act(() => {
        vi.advanceTimersByTime(30000)
      })
      fireEvent.click(button)

      await waitFor(() =>
        expect(
          screen.queryByText('Too many verification emails')
        ).not.toBeInTheDocument()
      )
    })

    it('should let another code be entered after a wrong one', async () => {
      renderPage(
        VALIDATE_EMAIL,
        { email: '', token: '123456' },
        'Invalid token'
      )
      fireEvent.click(screen.getByText('Verify With Code Instead'))
      const button = screen.getByRole('button', { name: 'Validate Email' })
      fireEvent.click(button)

      await waitFor(() =>
        expect(screen.getByText('Invalid token')).toBeInTheDocument()
      )
      expect(button).toBeDisabled()
      act(() => {
        vi.advanceTimersByTime(10000)
      })
      expect(button).toBeEnabled()
    })
  })
})

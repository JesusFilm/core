import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GraphQLError } from 'graphql'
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

  it('should show an error when another email cannot be sent', async () => {
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_VERIFICATION_REQUEST,
              variables: { input: {} }
            },
            result: {
              errors: [new GraphQLError('Too many verification emails')]
            }
          }
        ]}
      >
        <VerifyPage />
      </MockedProvider>
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Resend Validation Email' })
    )

    await waitFor(() =>
      expect(
        screen.getByText('Too many verification emails')
      ).toBeInTheDocument()
    )
  })
})

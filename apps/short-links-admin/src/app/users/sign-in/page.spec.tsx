import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UserCredential, signInWithEmailAndPassword } from 'firebase/auth'
import { useRouter, useSearchParams } from 'next/navigation'

import { loginWithGoogle } from '../../../libs/auth/firebase'

import SignIn from './page'

vi.mock('next/navigation', () => ({
  useRouter: vi.fn(),
  useSearchParams: vi.fn()
}))

vi.mock('../../../libs/auth/firebase', () => ({
  getFirebaseAuth: vi.fn(() => ({})),
  loginWithGoogle: vi.fn()
}))

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: vi.fn()
}))

const credential = {
  user: { getIdToken: vi.fn().mockResolvedValue('id-token') }
} as unknown as UserCredential

function mockRedirectParam(redirect?: string): void {
  vi.mocked(useSearchParams).mockReturnValue(
    new URLSearchParams(
      redirect != null ? { redirect } : {}
    ) as unknown as ReturnType<typeof useSearchParams>
  )
}

describe('SignIn', () => {
  const fetchMock = vi.fn()
  const push = vi.fn()
  const refresh = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockRedirectParam()
    vi.mocked(useRouter).mockReturnValue({
      push,
      refresh
    } as unknown as ReturnType<typeof useRouter>)
    vi.mocked(loginWithGoogle).mockResolvedValue(credential)
    vi.mocked(signInWithEmailAndPassword).mockResolvedValue(credential)
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens the app root after signing in with Google', async () => {
    render(<SignIn />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(push.mock.calls).toEqual([['/']])
  })

  it('opens the app root after signing in with email and password', async () => {
    render(<SignIn />)
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'user@example.com' }
    })
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'password' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(push.mock.calls).toEqual([['/']])
  })

  it.each([
    ['an absolute URL', 'https://example.com/links'],
    ['a protocol-relative URL', '//example.com'],
    ['a backslash host', '/\\example.com'],
    ['a javascript: URL', 'javascript:void(0)'],
    ['a path with an embedded tab', '/\t/example.com'],
    ['a path with an embedded newline', '/\n/example.com'],
    ['a path in the app', '/domains?status=active']
  ])(
    'opens the app root when the redirect parameter is %s',
    async (_description, redirect) => {
      mockRedirectParam(redirect)

      render(<SignIn />)
      fireEvent.click(
        screen.getByRole('button', { name: 'Sign in with Google' })
      )

      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
      expect(push.mock.calls).toEqual([['/']])
    }
  )
})

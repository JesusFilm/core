import { File } from 'node:buffer'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { McpImageUpload } from './McpImageUpload'

const mux = vi.hoisted(() => ({ createUpload: vi.fn() }))
vi.mock('@mux/upchunk', () => ({ UpChunk: mux }))
vi.mock('../../libs/auth', () => ({
  useAuth: () => ({
    user: {
      id: 'alice',
      token: 'controlled-firebase-token',
      isAnonymous: false
    }
  })
}))
const endpoint =
  'https://media.synthetic.example/mcp/uploads/12345678-1234-1234-1234-123456789abc'
const job = {
  jobId: '12345678-1234-1234-1234-123456789abc',
  journeyId: 'synthetic',
  clientId: 'client',
  state: 'waiting_for_file',
  mediaKind: 'image_upload',
  providerExpiresAt: null
}

describe('signed-in same-job upload continuation', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['one.png', 'image/png', 'image/png'],
    ['one.heic', '', 'image/heic'],
    ['one.heif', '', 'image/heif']
  ])(
    'posts %s directly to the provider and retains Admin MIME fallback',
    async (name, type, expectedMime) => {
      const calls: Array<{ url: string; init?: RequestInit }> = []
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        if (url === 'https://upload.imagedelivery.net/capability')
          return Response.json({ success: true })
        const action = new Headers(init?.headers).get('X-Upload-Action')
        if (action === 'bind') {
          if (typeof init?.body !== 'string')
            throw new Error('Expected a JSON manifest')
          expect(JSON.parse(init.body).mime).toBe(expectedMime)
        }
        return Response.json({
          data:
            action === 'bind'
              ? {
                  ...job,
                  state: 'provider_allocated',
                  upload: {
                    provider: 'cloudflare-images',
                    url: 'https://upload.imagedelivery.net/capability'
                  }
                }
              : { ...job, ...(action === 'resume' ? { state: 'ready' } : {}) }
        })
      })
      const { container } = render(<McpImageUpload endpoint={endpoint} />)
      await screen.findByText('Waiting for one file')
      fireEvent.change(container.querySelector('input')!, {
        target: { files: [new File(['png'], name, { type })] }
      })
      await screen.findByText(/Ready in your media library/)
      const provider = calls.find(
        (call) => call.url === 'https://upload.imagedelivery.net/capability'
      )!
      expect(provider.init?.method).toBe('POST')
      expect(provider.init?.body).toBeInstanceOf(FormData)
      expect(new Headers(provider.init?.headers).has('Authorization')).toBe(
        false
      )
      expect(
        calls
          .filter((call) => call.url === endpoint)
          .every((call) => call.init?.method !== 'PUT')
      ).toBe(true)
      expect(
        calls
          .filter((call) => call.url === endpoint)
          .every(
            (call) =>
              new Headers(call.init?.headers).get('Authorization') ===
              'JWT controlled-firebase-token'
          )
      ).toBe(true)
      expect(container.textContent).not.toContain(
        'https://upload.imagedelivery.net'
      )
    }
  )

  it('aborts the local Mux instance on cancel and uses the same authorized cancellation route', async () => {
    const abort = vi.fn()
    const listeners = new Map<string, () => void>()
    mux.createUpload.mockImplementation(() => ({
      abort,
      on: (name: string, callback: () => void) => listeners.set(name, callback)
    }))
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const action = new Headers(init?.headers).get('X-Upload-Action')
      return Response.json({
        data: {
          ...job,
          mediaKind: 'video_upload',
          state:
            action === 'cancel'
              ? 'cancel_requested'
              : action === 'bind'
                ? 'provider_allocated'
                : 'waiting_for_file',
          ...(action === 'bind'
            ? {
                upload: {
                  provider: 'mux',
                  url: 'https://storage.googleapis.com/capability'
                }
              }
            : {})
        }
      })
    })
    vi.stubGlobal('fetch', fetch)
    const { container } = render(<McpImageUpload endpoint={endpoint} />)
    await screen.findByText('Waiting for one file')
    fireEvent.change(container.querySelector('input')!, {
      target: { files: [new File(['video'], 'one.mp4', { type: 'video/mp4' })] }
    })
    await waitFor(() => expect(mux.createUpload).toHaveBeenCalled())
    fireEvent.click(screen.getByText('Cancel upload'))
    await waitFor(() => expect(abort).toHaveBeenCalledOnce())
    expect(
      fetch.mock.calls.some(
        ([, init]) =>
          new Headers(init?.headers).get('X-Upload-Action') === 'cancel'
      )
    ).toBe(true)
    expect(mux.createUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: 'https://storage.googleapis.com/capability',
        chunkSize: 5120
      })
    )
  })

  it('denies an unavailable current job without showing a picker or a capability', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: 'ACCESS_DENIED_OR_NOT_FOUND' }, { status: 403 })
    )
    const { container } = render(<McpImageUpload endpoint={endpoint} />)
    await screen.findByRole('alert')
    expect(container.querySelector('input')).toBeNull()
  })
})

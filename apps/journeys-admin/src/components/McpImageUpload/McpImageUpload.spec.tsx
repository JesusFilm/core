import { File } from 'node:buffer'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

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

function createDeferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

describe('signed-in same-job upload continuation', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(
    (['cloudflare-images', 'mux'] as const).flatMap((provider) =>
      (['preparation', 'bind'] as const).flatMap((pendingStage) =>
        (['cancel', 'unmount'] as const).map((stop) => ({
          provider,
          pendingStage,
          stop
        }))
      )
    )
  )(
    'does not start $provider after $stop during delayed $pendingStage',
    async ({ provider, pendingStage, stop }) => {
      const preparation = createDeferred<ArrayBuffer>()
      const allocation = createDeferred<Response>()
      const file = new File(
        ['bytes'],
        provider === 'mux' ? 'one.mp4' : 'one.png',
        { type: provider === 'mux' ? 'video/mp4' : 'image/png' }
      )
      const chunk = file.slice()
      const arrayBuffer = vi.spyOn(chunk, 'arrayBuffer')
      if (pendingStage === 'preparation')
        arrayBuffer.mockReturnValue(preparation.promise)
      vi.spyOn(file, 'slice').mockReturnValue(chunk)
      const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        if (url !== endpoint) return Response.json({ success: true })
        const action = new Headers(init?.headers).get('X-Upload-Action')
        if (action === 'bind') return await allocation.promise
        return Response.json({
          data: {
            ...job,
            mediaKind: provider === 'mux' ? 'video_upload' : 'image_upload',
            ...(action === 'cancel' ? { state: 'cancel_requested' } : {})
          }
        })
      })
      vi.stubGlobal('fetch', fetch)
      mux.createUpload.mockReset()
      mux.createUpload.mockReturnValue({ on: vi.fn(), abort: vi.fn() })
      const { container, unmount } = render(
        <McpImageUpload endpoint={endpoint} />
      )
      await screen.findByText('Waiting for one file')
      fireEvent.change(container.querySelector('input')!, {
        target: { files: [file] }
      })
      await waitFor(() => {
        if (pendingStage === 'preparation')
          expect(arrayBuffer).toHaveBeenCalled()
        else
          expect(fetch.mock.calls).toContainEqual([
            endpoint,
            expect.objectContaining({
              headers: expect.objectContaining({ 'X-Upload-Action': 'bind' })
            })
          ])
      })
      if (stop === 'unmount') unmount()
      else {
        fireEvent.click(screen.getByText('Cancel upload'))
        await waitFor(() =>
          expect(fetch.mock.calls).toContainEqual([
            endpoint,
            expect.objectContaining({
              headers: expect.objectContaining({ 'X-Upload-Action': 'cancel' })
            })
          ])
        )
      }
      await act(async () => {
        preparation.resolve(new ArrayBuffer(5))
        allocation.resolve(
          Response.json({
            data: {
              ...job,
              state: 'provider_allocated',
              upload: { provider, url: 'https://provider.synthetic/upload' }
            }
          })
        )
      })
      expect(fetch.mock.calls.every(([url]) => url === endpoint)).toBe(true)
      expect(mux.createUpload).not.toHaveBeenCalled()
      expect(
        fetch.mock.calls.some(
          ([, init]) =>
            new Headers(init?.headers).get('X-Upload-Action') === 'resume'
        )
      ).toBe(false)
      if (pendingStage === 'preparation')
        expect(
          fetch.mock.calls.some(
            ([, init]) =>
              new Headers(init?.headers).get('X-Upload-Action') === 'bind'
          )
        ).toBe(false)
    }
  )

  it.each(['cancel', 'unmount'] as const)(
    'ignores a late image transfer response after %s',
    async (stop) => {
      const response = createDeferred<Response>()
      const fetch = vi.fn(async (url: string, init?: RequestInit) => {
        if (url !== endpoint) return await response.promise
        const action = new Headers(init?.headers).get('X-Upload-Action')
        return Response.json({
          data: {
            ...job,
            ...(action === 'bind'
              ? {
                  state: 'provider_allocated',
                  upload: {
                    provider: 'cloudflare-images',
                    url: 'https://provider.synthetic/upload'
                  }
                }
              : {})
          }
        })
      })
      vi.stubGlobal('fetch', fetch)
      const { container, unmount } = render(
        <McpImageUpload endpoint={endpoint} />
      )
      await screen.findByText('Waiting for one file')
      fireEvent.change(container.querySelector('input')!, {
        target: {
          files: [new File(['png'], 'one.png', { type: 'image/png' })]
        }
      })
      await waitFor(() =>
        expect(fetch.mock.calls.some(([url]) => url !== endpoint)).toBe(true)
      )
      const signal = fetch.mock.calls.find(([url]) => url !== endpoint)?.[1]
        ?.signal
      if (stop === 'unmount') unmount()
      else fireEvent.click(screen.getByText('Cancel upload'))
      expect(signal?.aborted).toBe(true)
      await act(async () => response.resolve(Response.json({ success: true })))
      expect(
        fetch.mock.calls.some(
          ([, init]) =>
            new Headers(init?.headers).get('X-Upload-Action') === 'resume'
        )
      ).toBe(false)
    }
  )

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
    await act(async () => listeners.get('success')?.())
    expect(
      fetch.mock.calls.some(
        ([, init]) =>
          new Headers(init?.headers).get('X-Upload-Action') === 'resume'
      )
    ).toBe(false)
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

import type { Job } from 'bullmq'
import fetch from 'node-fetch'
import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { deliverPublicRevalidation } from './publicDelivery'

vi.mock('node-fetch')
const mockFetch = vi.mocked(fetch)
function fixture() {
  const db = mockDeep<PrismaClient>()
  const intent = {
    id: 'intent',
    kind: 'public_revalidation',
    status: 'pending',
    payload: {
      version: '1',
      revision: '2',
      paths: ['/home/live', '/home/embed/live']
    }
  }
  db.mcpEditEffect.findUnique.mockResolvedValue(intent as never)
  const job = {
    data: { intentId: 'intent', paths: ['https://untrusted.example'] },
    attemptsMade: 0,
    opts: { attempts: 5 }
  } as unknown as Job<{ intentId: string }>
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({ revalidated: true })
  } as never)
  return { db, intent, job }
}

describe('published worker acknowledgment', () => {
  beforeEach(() => vi.resetAllMocks())

  it('acknowledges only after every trusted path succeeds, with redirects and response time bounded', async () => {
    const { db, job } = fixture()
    await deliverPublicRevalidation(job, db)
    expect(
      mockFetch.mock.calls.map(([url]) =>
        typeof url === 'string' ? url : url instanceof URL ? url.href : url.url
      )
    ).toEqual([
      'https://example.com/api/revalidate?accessToken=test-token&path=%2Fhome%2Flive',
      'https://example.com/api/revalidate?accessToken=test-token&path=%2Fhome%2Fembed%2Flive'
    ])
    expect(mockFetch.mock.calls[0][1]).toEqual({
      redirect: 'error',
      timeout: 10000,
      size: 4096
    })
    expect(db.mcpEditEffect.updateMany).toHaveBeenCalledWith({
      where: { id: 'intent', kind: 'public_revalidation', status: 'pending' },
      data: { status: 'delivered', completedAt: expect.any(Date) }
    })
  })

  it.each(['http', 'network', 'incompatible'])(
    'rejects %s and partial failure for retry without acknowledging delivery',
    async (fault) => {
      const { db, job } = fixture()
      if (fault === 'http')
        mockFetch.mockResolvedValueOnce({ ok: false, status: 500 } as never)
      if (fault === 'network')
        mockFetch.mockRejectedValueOnce(new Error('private URL and token'))
      if (fault === 'incompatible')
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ ok: true })
        } as never)
      await expect(deliverPublicRevalidation(job, db)).rejects.toThrow(
        /^PUBLIC_REVALIDATION_FAILED$/
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(db.mcpEditEffect.updateMany).not.toHaveBeenCalled()
      await deliverPublicRevalidation(job, db)
      expect(db.mcpEditEffect.updateMany).toHaveBeenCalledOnce()
    }
  )

  it('retains exhausted intent and skips duplicate delivery after a committed acknowledgment', async () => {
    const { db, intent, job } = fixture()
    job.attemptsMade = 4
    mockFetch.mockRejectedValue(new Error('controlled outage'))
    await expect(deliverPublicRevalidation(job, db)).rejects.toThrow(
      'PUBLIC_REVALIDATION_FAILED'
    )
    expect(db.mcpEditEffect.updateMany).toHaveBeenCalledWith({
      where: { id: 'intent', kind: 'public_revalidation', status: 'pending' },
      data: { status: 'failed' }
    })
    intent.status = 'delivered'
    mockFetch.mockClear()
    await deliverPublicRevalidation(job, db)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('retries a lost database acknowledgment after successful invalidation', async () => {
    const { db, job } = fixture()
    db.mcpEditEffect.updateMany.mockRejectedValueOnce(
      new Error('lost acknowledgment')
    )
    await expect(deliverPublicRevalidation(job, db)).rejects.toThrow(
      'PUBLIC_REVALIDATION_FAILED'
    )
    await deliverPublicRevalidation(job, db)
    expect(mockFetch).toHaveBeenCalledTimes(4)
    expect(db.mcpEditOperation.create).not.toHaveBeenCalled()
  })
})

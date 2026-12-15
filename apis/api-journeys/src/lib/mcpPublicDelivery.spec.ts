import { type Job, type Queue } from 'bullmq'
import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import {
  dispatchPublicRevalidations,
  publicJourneyPaths,
  retryPublicRevalidation
} from './mcpPublicDelivery'

const payload = {
  version: '1',
  revision: '8',
  paths: ['/home/live', '/home/embed/live']
}
const intent = {
  id: 'intent',
  kind: 'public_revalidation',
  status: 'pending',
  payload
}

function fixture() {
  const db = mockDeep<PrismaClient>()
  const queue = mockDeep<Queue>()
  db.mcpEditEffect.findMany
    .mockResolvedValue([])
    .mockResolvedValueOnce([intent] as never)
  db.mcpEditEffect.findUnique.mockResolvedValue(intent as never)
  return { db, queue }
}

describe('durable published delivery', () => {
  it('resolves root, embed and both step identities on every supported team domain, excluding Campaign and foreign domains', async () => {
    const { db } = fixture()
    db.block.findMany.mockResolvedValue([
      { id: 'step-id', slug: 'first' }
    ] as never)
    db.customDomain.findMany.mockResolvedValue([
      {
        name: 'all.example',
        teamId: 'team',
        campaignId: null,
        routeAllTeamJourneys: true,
        journeyCollectionId: null
      },
      {
        name: 'collection.example',
        teamId: 'team',
        campaignId: null,
        routeAllTeamJourneys: false,
        journeyCollectionId: 'collection'
      },
      {
        name: 'campaign.example',
        teamId: 'team',
        campaignId: 'campaign',
        routeAllTeamJourneys: false,
        journeyCollectionId: null
      },
      {
        name: 'foreign.example',
        teamId: 'other',
        campaignId: null,
        routeAllTeamJourneys: true,
        journeyCollectionId: null
      },
      {
        name: 'https://private.example/path',
        teamId: 'team',
        campaignId: null,
        routeAllTeamJourneys: true,
        journeyCollectionId: null
      }
    ] as never)
    expect(
      await publicJourneyPaths(db, {
        id: 'journey',
        teamId: 'team',
        slug: 'live'
      })
    ).toEqual([
      '/home/live',
      '/home/embed/live',
      '/home/live/step-id',
      '/home/live/first',
      '/all.example/live',
      '/all.example/embed/live',
      '/all.example/live/step-id',
      '/all.example/live/first',
      '/collection.example/live',
      '/collection.example/embed/live',
      '/collection.example/live/step-id',
      '/collection.example/live/first'
    ])
    expect(db.block.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { journeyId: 'journey', typename: 'StepBlock', deletedAt: null }
      })
    )
  })

  it('leaves a saved intent pending during queue outage and dispatches it after restart with bounded retry and one identity', async () => {
    const { db, queue } = fixture()
    queue.getJob.mockRejectedValueOnce(new Error('controlled outage'))
    expect(await dispatchPublicRevalidations(db, queue)).toBe(1)
    expect(db.mcpEditEffect.updateMany).not.toHaveBeenCalled()
    db.mcpEditEffect.findMany.mockResolvedValueOnce([intent] as never)
    queue.getJob.mockResolvedValue(undefined)
    expect(await dispatchPublicRevalidations(db, queue)).toBe(0)
    expect(queue.add).toHaveBeenCalledWith(
      'mcp-public-revalidation',
      { intentId: 'intent' },
      {
        jobId: 'mcp-public-intent',
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: false
      }
    )
    const existing = mockDeep<Job>()
    existing.getState.mockResolvedValue('waiting')
    queue.getJob.mockResolvedValue(existing)
    db.mcpEditEffect.findMany.mockResolvedValueOnce([intent] as never)
    await dispatchPublicRevalidations(db, queue)
    expect(queue.add).toHaveBeenCalledTimes(1)
  })

  it('recovers a lost queue job without re-executing content, and holds exhausted delivery for explicit operator recovery', async () => {
    const { db, queue } = fixture()
    const job = mockDeep<Job>()
    job.getState.mockResolvedValue('failed')
    queue.getJob.mockResolvedValue(job)
    expect(await dispatchPublicRevalidations(db, queue)).toBe(1)
    expect(db.mcpEditEffect.updateMany).toHaveBeenCalledWith({
      where: { id: 'intent', kind: 'public_revalidation', status: 'pending' },
      data: { status: 'failed' }
    })
    db.mcpEditEffect.findUnique.mockResolvedValue({
      ...intent,
      status: 'failed'
    } as never)
    await retryPublicRevalidation(db, queue, 'intent')
    expect(job.remove).toHaveBeenCalledOnce()
    expect(db.mcpEditEffect.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'intent', kind: 'public_revalidation', status: 'failed' },
      data: { status: 'pending', completedAt: null }
    })
    db.mcpEditEffect.findMany.mockResolvedValueOnce([intent] as never)
    queue.getJob.mockResolvedValue(undefined)
    await dispatchPublicRevalidations(db, queue)
    expect(queue.add).toHaveBeenCalledOnce()
    expect(db.mcpEditOperation.create).not.toHaveBeenCalled()
  })

  it('cannot recover a delivered or still active intent', async () => {
    const { db, queue } = fixture()
    db.mcpEditEffect.findUnique.mockResolvedValue({
      ...intent,
      status: 'delivered'
    } as never)
    await expect(retryPublicRevalidation(db, queue, 'intent')).rejects.toThrow(
      'NOT_RETRYABLE'
    )
    db.mcpEditEffect.findUnique.mockResolvedValue({
      ...intent,
      status: 'failed'
    } as never)
    const job = mockDeep<Job>()
    job.getState.mockResolvedValue('active')
    queue.getJob.mockResolvedValue(job)
    await expect(retryPublicRevalidation(db, queue, 'intent')).rejects.toThrow(
      'STILL_ACTIVE'
    )
    expect(db.mcpEditEffect.updateMany).not.toHaveBeenCalled()
  })
})

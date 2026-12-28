import type { McpMediaAllocation } from '@core/prisma/media/client'
import { mediaStartInput } from '@core/yoga/mcp/mediaJobContract'

import {
  mockLegacyUploads,
  mockMediaAllocations
} from '../../test/mediaAllocationMock'
import { prismaMock } from '../../test/prismaMock'

import { reserveMediaAllocation } from './mcpMediaAllocation'

describe('Media file capacity admission', () => {
  it.each([false, true])(
    'admits a fresh file with one active slot and seeded deletion evidence, legacy: %s',
    async (legacy) => {
      const allocations = mockMediaAllocations(prismaMock)
      const legacyUploads = mockLegacyUploads(prismaMock)
      const claim: McpMediaAllocation = {
        connectionId: 'original-connection',
        key: 'original-file',
        userId: 'alice',
        journeyId: 'journey',
        kind: 'video_upload',
        resourceId: 'original-video',
        payloadHash: 'original-hash',
        uploadProviderId: 'original-upload',
        uploadAssetId: 'original-asset',
        uploadTerminal: null,
        uploadObservedAt: null,
        uploadNextObservationAt: null
      }
      const other = { ...claim, resourceId: 'other-video', key: 'other-file' }
      allocations.set('other', other)
      const legacyClaim = {
        id: claim.resourceId,
        kind: claim.kind,
        userId: claim.userId,
        teamId: 'team',
        mcpUpload: {
          connectionId: claim.connectionId,
          journeyId: claim.journeyId,
          payloadHash: claim.payloadHash
        },
        uploadProviderId: claim.uploadProviderId,
        uploadAssetId: claim.uploadAssetId,
        uploadTerminal: null as string | null,
        uploadObservedAt: null,
        uploadNextObservationAt: null
      }
      if (legacy) legacyUploads.set('original', legacyClaim)
      else allocations.set('original', claim)
      prismaMock.$queryRaw.mockImplementation((query) => {
        if (
          Array.isArray(query) &&
          query.join('').includes('active_file_uploads')
        )
          return Promise.resolve([
            {
              count: [
                ...allocations.values(),
                ...legacyUploads.values()
              ].filter((row) => row.userId === 'alice' && !row.uploadTerminal)
                .length
            }
          ]) as never
        return Promise.resolve([]) as never
      })
      const input = mediaStartInput.parse({
        journeyId: 'journey',
        kind: 'video_upload',
        idempotencyKey: 'fresh-file',
        file: {
          name: 'fresh.mp4',
          mime: 'video/mp4',
          size: 100,
          sha256: 'a'.repeat(64)
        }
      })
      const reserve = () =>
        reserveMediaAllocation(
          prismaMock,
          {
            userId: 'alice',
            connectionId: 'fresh-connection',
            journeyId: 'journey'
          },
          input
        )

      await expect(reserve()).rejects.toThrow('LIMIT_EXCEEDED')
      expect(prismaMock.mcpMediaAllocation.createMany).not.toHaveBeenCalled()
      const deleted = legacy ? legacyClaim : claim
      deleted.uploadTerminal = 'mux_asset:deleted'

      await expect(reserve()).resolves.toMatchObject({ created: true })

      expect(other.uploadTerminal).toBeNull()
      expect(deleted.uploadTerminal).toBe('mux_asset:deleted')
      expect(prismaMock.mcpMediaAllocation.createMany).toHaveBeenCalledOnce()
      expect(prismaMock.$queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([expect.stringContaining('FOR UPDATE')]),
        'alice'
      )
    }
  )
})

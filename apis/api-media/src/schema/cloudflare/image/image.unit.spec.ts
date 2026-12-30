import { mockDeep } from 'vitest-mock-extended'

import {
  type CloudflareImage,
  type Prisma,
  mediaRootClient,
  mediaTransactionScope
} from '@core/prisma/media/client'

import { prismaMock } from '../../../../test/prismaMock'
import { cloudflareUploadProvider } from '../../../lib/mcpImageProvider'
import { mcpImageUploadComplete } from '../../../lib/mcpImageUploadStatus'
import {
  type McpUploadContext,
  allocateMcpImageUpload
} from '../../../lib/mcpMediaUpload'
import { retainUploadObservation } from '../../../lib/mcpMediaUploadEvidence'
import { queue } from '../../../workers/processImageBlurhash/queue'
import { builder } from '../../builder'

import { createImageByDirectUpload, deleteImage } from './service'

import './image'

vi.mock('../../builder', async () => {
  const { fieldBuilderMock } = await vi.importActual<
    typeof import('@core/yoga/fieldBuilder.mock')
  >('@core/yoga/fieldBuilder.mock')
  return { builder: fieldBuilderMock() }
})
vi.mock('./enums', () => ({ ImageAspectRatio: 'ImageAspectRatio' }))
vi.mock('./inputs', () => ({
  ImageInput: 'ImageInput',
  VideoImagesFilter: 'VideoImagesFilter'
}))
vi.mock('./service', () => ({
  createImageByDirectUpload: vi.fn(),
  deleteImage: vi.fn()
}))
const provider = vi.hoisted(() => ({ status: vi.fn() }))
vi.mock('../../../lib/mcpImageProvider', () => ({
  cloudflareUploadProvider: vi.fn(() => provider)
}))
vi.mock('../../../lib/mcpMediaUploadEvidence', () => ({
  retainUploadObservation: vi.fn()
}))
vi.mock('../../../lib/mcpImageUploadStatus', () => ({
  mcpImageUploadComplete: vi.fn()
}))
vi.mock('../../../lib/mcpMediaUpload', () => ({
  allocateMcpImageUpload: vi.fn()
}))
vi.mock('../../../lib/journeysAccess/journeysAccess', () => ({}))

const { resolve } = builder as unknown as ReturnType<
  typeof import('@core/yoga/fieldBuilder.mock').fieldBuilderMock
>
type Context = { user: { id: string }; mcpUpload?: McpUploadContext }
const allocate = resolve<[object, null, object, Context], Promise<unknown>>(
  'createCloudflareUploadByFile'
)
const complete = resolve<[null, { id: string }, Context], Promise<boolean>>(
  'cloudflareUploadComplete'
)
const report = resolve<
  [null, { id: string; httpStatus: number }, Context],
  Promise<boolean>
>('reportCloudflareUploadFailure')
const remove = resolve<
  [null, { id: string }, { user: { id: string }; currentRoles: string[] }],
  Promise<boolean>
>('deleteCloudflareImage')

function deletionFixture() {
  const image = mockDeep<CloudflareImage>({
    id: 'image',
    userId: 'owner',
    teamId: 'team',
    uploaded: false,
    mcpUpload: {
      connectionId: 'connection',
      journeyId: 'journey',
      payloadHash: 'hash'
    }
  })
  prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue(image)
  provider.status.mockResolvedValue('ready')
  return image
}

describe('isolated MCP image resolver decisions', () => {
  const mcpUpload = mockDeep<McpUploadContext>()
  const context = { user: { id: 'owner' }, mcpUpload }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(retainUploadObservation).mockReset()
    mcpUpload.userId = 'owner'
  })

  it('retains readiness before owner deletion makes the provider image unavailable', async () => {
    const image = deletionFixture()
    vi.mocked(deleteImage).mockImplementationOnce(async () => {
      provider.status.mockResolvedValue('unknown')
    })

    await expect(
      remove(null, { id: image.id }, { user: context.user, currentRoles: [] })
    ).resolves.toBe(true)

    expect(provider.status).toHaveBeenCalledExactlyOnceWith(image.id)
    expect(retainUploadObservation).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        id: image.id,
        kind: 'image_upload',
        userId: image.userId,
        teamId: image.teamId,
        mcpUpload: image.mcpUpload,
        uploadProviderId: image.id
      },
      { terminal: 'cloudflare:ready' }
    )
    expect(
      vi.mocked(retainUploadObservation).mock.calls[0][0] === mediaRootClient
    ).toBe(true)
    expect(
      vi.mocked(retainUploadObservation).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(deleteImage).mock.invocationCallOrder[0])
    expect(vi.mocked(deleteImage).mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.cloudflareImage.delete.mock.invocationCallOrder[0]
    )
    expect(await provider.status(image.id)).toBe('unknown')
  })

  it('routes readiness independently when remote success precedes a local cleanup failure', async () => {
    const image = deletionFixture()
    const sourceTransaction = mockDeep<Prisma.TransactionClient>()
    vi.mocked(deleteImage).mockImplementationOnce(async () => {
      provider.status.mockResolvedValue('unknown')
    })
    prismaMock.cloudflareImage.delete.mockRejectedValueOnce(
      new Error('local cleanup rolled back')
    )
    vi.mocked(retainUploadObservation).mockImplementationOnce(async (media) => {
      expect(media === mediaRootClient).toBe(true)
      expect(deleteImage).not.toHaveBeenCalled()
    })

    await expect(
      mediaTransactionScope.run(sourceTransaction, () =>
        remove(null, { id: image.id }, { user: context.user, currentRoles: [] })
      )
    ).rejects.toThrow('local cleanup rolled back')

    expect(deleteImage).toHaveBeenCalledExactlyOnceWith(image.id)
    await expect(
      remove(null, { id: image.id }, { user: context.user, currentRoles: [] })
    ).resolves.toBe(true)
    expect(retainUploadObservation).toHaveBeenCalledTimes(2)
    expect(prismaMock.cloudflareImage.delete).toHaveBeenCalledTimes(2)
  })

  it.each(['processing', 'unknown'])(
    'keeps %s readiness inconclusive during deletion',
    async (status) => {
      const image = deletionFixture()
      provider.status.mockResolvedValue(status)

      await expect(
        remove(null, { id: image.id }, { user: context.user, currentRoles: [] })
      ).resolves.toBe(true)

      expect(provider.status).toHaveBeenCalledExactlyOnceWith(image.id)
      expect(retainUploadObservation).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.objectContaining({ id: image.id, userId: image.userId }),
        {}
      )
      expect(deleteImage).toHaveBeenCalledExactlyOnceWith(image.id)
    }
  )

  it.each(['provider', 'evidence'])(
    'preserves the remote image when the %s step fails',
    async (failure) => {
      const image = deletionFixture()
      const error = new Error('controlled failure')
      if (failure === 'provider') provider.status.mockRejectedValueOnce(error)
      else vi.mocked(retainUploadObservation).mockRejectedValueOnce(error)

      await expect(
        remove(null, { id: image.id }, { user: context.user, currentRoles: [] })
      ).rejects.toThrow('controlled failure')

      expect(deleteImage).not.toHaveBeenCalled()
      expect(prismaMock.cloudflareImage.delete).not.toHaveBeenCalled()
    }
  )

  it.each([{ currentRoles: [] }, { currentRoles: ['publisher'] }])(
    'preserves ordinary editor deletion for roles $currentRoles',
    async ({ currentRoles }) => {
      const image = deletionFixture()
      image.mcpUpload = null

      await expect(
        remove(null, { id: image.id }, { user: context.user, currentRoles })
      ).resolves.toBe(true)

      expect(prismaMock.cloudflareImage.findUniqueOrThrow).toHaveBeenCalledWith(
        {
          where: currentRoles.includes('publisher')
            ? { id: image.id }
            : { id: image.id, userId: 'owner' }
        }
      )
      expect(deleteImage).toHaveBeenCalledExactlyOnceWith(image.id)
      expect(cloudflareUploadProvider).not.toHaveBeenCalled()
      expect(retainUploadObservation).not.toHaveBeenCalled()
    }
  )

  it('does not observe or delete another owners provider image as a publisher', async () => {
    const image = deletionFixture()

    await expect(
      remove(
        null,
        { id: image.id },
        {
          user: { id: 'publisher' },
          currentRoles: ['publisher']
        }
      )
    ).resolves.toBe(true)

    expect(cloudflareUploadProvider).not.toHaveBeenCalled()
    expect(retainUploadObservation).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        id: image.id,
        kind: 'image_upload',
        userId: image.userId,
        teamId: image.teamId,
        mcpUpload: image.mcpUpload,
        uploadProviderId: image.id
      },
      {}
    )
    expect(
      vi.mocked(retainUploadObservation).mock.invocationCallOrder[0]
    ).toBeLessThan(
      prismaMock.cloudflareImage.delete.mock.invocationCallOrder[0]
    )
    expect(deleteImage).not.toHaveBeenCalled()
    expect(prismaMock.cloudflareImage.delete).toHaveBeenCalledWith({
      where: { id: image.id }
    })
  })

  it('waits for the unresolved claim to commit before publisher cleanup', async () => {
    const image = deletionFixture()
    let committed!: () => void
    vi.mocked(retainUploadObservation).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          committed = resolve
        })
    )
    const deletion = remove(
      null,
      { id: image.id },
      {
        user: { id: 'publisher' },
        currentRoles: ['publisher']
      }
    )
    await vi.waitFor(() =>
      expect(retainUploadObservation).toHaveBeenCalledOnce()
    )
    expect(prismaMock.cloudflareImage.delete).not.toHaveBeenCalled()
    committed()
    await expect(deletion).resolves.toBe(true)
    expect(prismaMock.cloudflareImage.delete).toHaveBeenCalledOnce()
  })

  it('preserves the local record when publisher claim retention fails', async () => {
    const image = deletionFixture()
    vi.mocked(retainUploadObservation).mockRejectedValueOnce(
      new Error('claim failed')
    )
    await expect(
      remove(
        null,
        { id: image.id },
        {
          user: { id: 'publisher' },
          currentRoles: ['publisher']
        }
      )
    ).rejects.toThrow('claim failed')
    expect(prismaMock.cloudflareImage.delete).not.toHaveBeenCalled()
    expect(deleteImage).not.toHaveBeenCalled()
  })

  it('routes restricted allocation to the owning upload module', async () => {
    const image = { id: 'image' }
    vi.mocked(allocateMcpImageUpload).mockResolvedValue(image as never)
    await expect(allocate({}, null, {}, context)).resolves.toEqual(image)
    expect(allocateMcpImageUpload).toHaveBeenCalledWith(
      mcpUpload,
      {},
      createImageByDirectUpload
    )
    expect(prismaMock.cloudflareImage.create).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'keeps processing completion pending for failure report=%s',
    async (failureReport) => {
      vi.mocked(mcpImageUploadComplete).mockResolvedValue(false)
      const result = failureReport
        ? await report(null, { id: 'image', httpStatus: 415 }, context)
        : await complete(null, { id: 'image' }, context)
      expect(result).toBe(false)
      expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
      expect(queue.add).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'marks a ready image complete and queues blurhash only when uploaded=%s',
    async (uploaded) => {
      vi.mocked(mcpImageUploadComplete).mockResolvedValue(true)
      prismaMock.cloudflareImage.findUniqueOrThrow.mockResolvedValue({
        uploaded
      } as never)
      await expect(complete(null, { id: 'image' }, context)).resolves.toBe(true)
      expect(prismaMock.cloudflareImage.findUniqueOrThrow).toHaveBeenCalledWith(
        { where: { id: 'image', userId: 'owner' } }
      )
      expect(prismaMock.cloudflareImage.update).toHaveBeenCalledTimes(
        uploaded ? 0 : 1
      )
      expect(queue.add).toHaveBeenCalledTimes(uploaded ? 0 : 1)
      expect(mcpUpload.check).toHaveBeenCalledOnce()
    }
  )

  it('passes a failure report to the owning status check', async () => {
    vi.mocked(mcpImageUploadComplete).mockResolvedValue(false)
    await report(null, { id: 'image', httpStatus: 415 }, context)
    expect(mcpImageUploadComplete).toHaveBeenCalledWith(mcpUpload, 'image', 415)
  })

  it('denies ordinary Admin failure reports', async () => {
    await expect(
      report(null, { id: 'image', httpStatus: 415 }, { user: context.user })
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    expect(mcpImageUploadComplete).not.toHaveBeenCalled()
    expect(prismaMock.cloudflareImage.update).not.toHaveBeenCalled()
  })
})

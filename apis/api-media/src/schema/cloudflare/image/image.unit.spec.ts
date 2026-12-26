import { mockDeep } from 'vitest-mock-extended'

import { prismaMock } from '../../../../test/prismaMock'
import { mcpImageUploadComplete } from '../../../lib/mcpImageUploadStatus'
import {
  type McpUploadContext,
  allocateMcpImageUpload
} from '../../../lib/mcpMediaUpload'
import { queue } from '../../../workers/processImageBlurhash/queue'
import { builder } from '../../builder'

import { createImageByDirectUpload } from './service'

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
vi.mock('./service', () => ({ createImageByDirectUpload: vi.fn() }))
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

describe('isolated MCP image resolver decisions', () => {
  const mcpUpload = mockDeep<McpUploadContext>()
  const context = { user: { id: 'owner' }, mcpUpload }

  beforeEach(() => {
    vi.clearAllMocks()
    mcpUpload.userId = 'owner'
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

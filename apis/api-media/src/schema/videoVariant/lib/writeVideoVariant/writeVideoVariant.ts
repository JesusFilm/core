import { Prisma, prisma } from '@core/prisma/media/client'
import type { VideoVariant } from '@core/prisma/media/client'

// The single write path for Variants carrying editor-supplied media: the
// videoVariantCreate / videoVariantUpdate mutations and the upload pipeline.
// A rule about what such a write may contain belongs here. System writes
// (placeholder parent variants, reconciliation, scripts) do not use it.

export async function createVideoVariant(
  args: Prisma.VideoVariantCreateArgs
): Promise<VideoVariant> {
  return await prisma.videoVariant.create(args)
}

export async function updateVideoVariant(
  args: Prisma.VideoVariantUpdateArgs
): Promise<VideoVariant> {
  return await prisma.videoVariant.update(args)
}

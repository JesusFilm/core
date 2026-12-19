import { createHash, timingSafeEqual } from 'node:crypto'

import { z } from 'zod'

import { invalidateMediaComponentCache } from '../../../lib/cache'
import { logger } from '../../../logger'

export const dynamic = 'force-dynamic'

const revalidateBodySchema = z.object({
  mediaComponentId: z.string().min(1)
})

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

function isAuthorized(request: Request): boolean {
  const secret = process.env.REVALIDATE_SECRET
  if (secret == null || secret === '') return false

  const authorization = request.headers.get('authorization') ?? ''
  return timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))
}

export async function POST(request: Request): Promise<Response> {
  if (!isAuthorized(request))
    return Response.json({ message: 'Unauthorized' }, { status: 401 })

  const body = revalidateBodySchema.safeParse(
    await request.json().catch(() => null)
  )
  if (!body.success)
    return Response.json(
      { message: 'mediaComponentId is required' },
      { status: 400 }
    )

  const { mediaComponentId } = body.data
  try {
    const deletedCount = await invalidateMediaComponentCache(mediaComponentId)
    return Response.json({ mediaComponentId, deletedCount })
  } catch (error) {
    logger.error(
      { error, mediaComponentId },
      'Failed to invalidate media component cache'
    )
    return Response.json(
      { message: 'Cache invalidation failed' },
      { status: 500 }
    )
  }
}

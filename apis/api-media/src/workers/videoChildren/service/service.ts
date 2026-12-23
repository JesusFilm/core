import { Logger } from 'pino'

import { prisma } from '@core/prisma/media/client'

import { bumpVideoAndAncestorsUpdatedAt } from '../../../lib/bumpVideoUpdatedAt'

async function getVideoIds(): Promise<string[]> {
  const videos = await prisma.video.findMany({
    select: { id: true }
  })
  return videos.map((video) => video.id)
}

export async function service(logger?: Logger): Promise<void> {
  logger?.info('video children import started')

  const videoIds = await getVideoIds()

  if (videoIds.length === 0) {
    logger?.info('no video ids found')
    return
  }

  // A video is relevant if it currently declares children via childIds, or
  // if it still has stale children connected from a previous run whose
  // childIds has since shrunk to empty — both need their children relation
  // replaced to match childIds exactly.
  const videos = await prisma.video.findMany({
    select: { id: true, childIds: true, children: { select: { id: true } } },
    where: {
      OR: [{ childIds: { isEmpty: false } }, { children: { some: {} } }]
    }
  })
  const changedVideoIds: string[] = []
  for (const video of videos) {
    const nextChildIds = video.childIds.filter((id) => videoIds.includes(id))
    const currentChildIds = new Set(video.children?.map((child) => child.id))
    try {
      await prisma.video.update({
        where: { id: video.id },
        data: {
          children: {
            set: nextChildIds.map((id) => ({ id }))
          }
        }
      })
      // Only real link changes: bumping every container on every run would
      // make incremental consumers re-read all of them.
      const nextChildIdSet = new Set(nextChildIds)
      if (
        nextChildIdSet.size !== currentChildIds.size ||
        [...nextChildIdSet].some((id) => !currentChildIds.has(id))
      )
        changedVideoIds.push(video.id)
    } catch (error) {
      logger?.error(error)
    }
  }

  try {
    await bumpVideoAndAncestorsUpdatedAt(changedVideoIds)
  } catch (error) {
    logger?.error(error)
  }

  logger?.info('video children import finished')
}

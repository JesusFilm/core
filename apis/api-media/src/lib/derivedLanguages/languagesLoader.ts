import DataLoader from 'dataloader'

import { languagesFor } from '@core/prisma/media/derivedLanguages'

/** Batches lookups made in the same tick. Keeps nothing between them. */
export const languagesLoader = new DataLoader<string, string[]>(
  async (videoIds) => {
    const languages = await languagesFor(videoIds)
    return videoIds.map((id) => languages.get(id) ?? [])
  },
  { cache: false }
)

export async function withLanguagesOnly<T extends { id: string }>(
  videos: T[]
): Promise<T[]> {
  const languages = await Promise.all(
    videos.map(({ id }) => languagesLoader.load(id))
  )
  return videos.filter((_video, index) => languages[index].length > 0)
}

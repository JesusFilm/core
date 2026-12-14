import { Platform, Prisma } from '@core/prisma/media/client'

// api-media hides a video from any client named in its restrictViewPlatforms.
// Routes that read Prisma directly skip api-media, so they must apply the same
// rule in their own where clause. Mirrors api-media's videos query filter.
export const visibleToArclight = {
  NOT: { restrictViewPlatforms: { has: Platform.arclight } }
} satisfies Prisma.VideoWhereInput

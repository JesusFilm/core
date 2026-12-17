import { z } from 'zod'

/** Dependency-neutral so read, edit and decision contracts share one vocabulary. */
export const authoringFeature = z.enum([
  'aiChatEditor',
  'websiteMode',
  'editJourneyTrackingMetrics',
  'mediaLibrary'
])
export type AuthoringFeature = z.infer<typeof authoringFeature>
export const authoringFeatures = z
  .array(authoringFeature)
  .max(authoringFeature.options.length)

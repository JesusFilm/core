import { configuredMedia } from '@core/yoga/mcp/mediaAvailability'

import { imageGenerationConfiguration } from '../schema/cloudflare/image/generation'

export function configuredApiMedia(env: NodeJS.ProcessEnv) {
  const availability = configuredMedia(env)
  return {
    ...availability,
    imageGeneration:
      availability.imageGeneration &&
      imageGenerationConfiguration.safeParse(env).success
  }
}

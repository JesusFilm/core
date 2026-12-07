import { z } from 'zod'

import { imageByteLimit } from '@core/yoga/mcp/mediaJobContract'

import {
  generateImage,
  imageGenerationConfiguration,
  validateGeneratedImage
} from '../schema/cloudflare/image/generation'

import { cloudflareUploadProvider } from './mcpImageProvider'

export const generatedImageMetadata = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  blurhash: z.string().min(1)
})
export interface ImageGenerationProvider {
  dispatch(
    id: string,
    prompt: string
  ): Promise<'rejected' | 'processing' | 'ready'>
  status(
    id: string
  ): Promise<
    | 'unknown'
    | 'processing'
    | { state: 'ready'; metadata: z.infer<typeof generatedImageMetadata> }
  >
}

/** Workers AI has no retrieval API for a lost synchronous response. Only the
 * persisted Images identity can recover success; absence never authorizes POST.
 * No SDK retries, prompt logging, provider errors or arbitrary URLs are used.
 */
export function cloudflareGenerationProvider(
  env: NodeJS.ProcessEnv
): ImageGenerationProvider {
  const configuration = imageGenerationConfiguration.parse(env)
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_IMAGES_TOKEN: token } =
    configuration
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}`
  const images = cloudflareUploadProvider(env)
  return {
    async dispatch(id, prompt) {
      try {
        const image = await generateImage(prompt, configuration)
        if (image === 'rejected') return 'rejected'
        return await images.dispatch(id, image.bytes, image.mime)
      } catch {
        throw new Error('Generation handoff unresolved')
      }
    },
    async status(id) {
      try {
        const state = await images.status(id)
        if (state !== 'ready') return state
        const response = await fetch(
          `${base}/images/v1/${encodeURIComponent(id)}/blob`,
          {
            headers: { Authorization: `Bearer ${token}` },
            redirect: 'error',
            signal: AbortSignal.timeout(10000)
          }
        )
        if (!response.ok || !response.body) return 'unknown'
        const reader = response.body.getReader()
        const parts: Uint8Array[] = []
        let size = 0
        try {
          while (true) {
            const next = await reader.read()
            if (next.done) break
            size += next.value.length
            if (size > imageByteLimit) return 'unknown'
            parts.push(next.value)
          }
        } finally {
          await reader.cancel().catch(() => undefined)
        }
        return {
          state: 'ready',
          metadata: (await validateGeneratedImage(Buffer.concat(parts)))
            .metadata
        }
      } catch {
        return 'unknown'
      }
    }
  }
}

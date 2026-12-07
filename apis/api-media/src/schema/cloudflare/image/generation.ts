import sharp from 'sharp'
import { z } from 'zod'

import { imageByteLimit } from '@core/yoga/mcp/mediaJobContract'
import { boundedJson } from '@core/yoga/mcp/readContract'

import { imageHash, validateImageInput } from '../../../lib/mcpImageInput'

export const imageGenerationConfiguration = z.object({
  CLOUDFLARE_ACCOUNT_ID: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  CLOUDFLARE_IMAGES_TOKEN: z.string().trim().min(1)
})

export async function validateGeneratedImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > imageByteLimit)
    throw new Error('Invalid generated image')
  const { format } = await sharp(bytes).metadata()
  if (format !== 'jpeg' && format !== 'png')
    throw new Error('Invalid generated image')
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png'
  const metadata = await validateImageInput(bytes, {
    name: `generated.${format}`,
    mime,
    size: bytes.length,
    sha256: imageHash(bytes)
  })
  return { bytes, mime, metadata }
}

/** One synchronous Workers AI request. A lost response never permits a retry.
 * Storage and any recovery remain the caller's responsibility.
 */
export async function generateImage(
  prompt: string,
  env: NodeJS.ProcessEnv = process.env
) {
  const config = imageGenerationConfiguration.parse(env)
  try {
    const body = new FormData()
    body.set('prompt', prompt)
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-2-klein-9b`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.CLOUDFLARE_IMAGES_TOKEN}`
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(20000)
      }
    )
    if (!response.ok) {
      if ([401, 403, 413, 415].includes(response.status)) {
        const rejection = z
          .object({
            success: z.literal(false),
            result: z.null().optional(),
            errors: z.array(z.object({ code: z.number().int() })).min(1)
          })
          .safeParse(
            await boundedJson(new Response(response.body)).catch(
              () => undefined
            )
          )
        if (rejection.success) return 'rejected' as const
      }
      throw new Error('Unresolved generation')
    }
    const encodedLimit = Math.ceil(imageByteLimit / 3) * 4
    const value = z
      .object({
        success: z.literal(true),
        result: z.object({ image: z.string().min(1).max(encodedLimit) })
      })
      .parse(await boundedJson(response, encodedLimit + 16384))
    const encoded = value.result.image
    if (encoded.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(encoded))
      throw new Error('Invalid generated image')
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.toString('base64') !== encoded)
      throw new Error('Invalid generated image')
    return await validateGeneratedImage(bytes)
  } catch {
    throw new Error('Generation handoff unresolved')
  }
}

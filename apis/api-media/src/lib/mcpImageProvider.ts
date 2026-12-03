import 'cloudflare/shims/web'

import { APIError } from 'cloudflare'
import { z } from 'zod'

import { boundedJson } from '@core/yoga/mcp/readContract'

import { logger } from '../logger'
import { createImageByDirectUpload } from '../schema/cloudflare/image/service'

export interface ProviderUpload {
  provider: 'cloudflare-images' | 'mux'
  url: string
  method: 'POST' | 'PUT'
  encoding: 'multipart/form-data' | 'application/octet-stream'
}
export interface ImageUploadProvider {
  allocate(id: string): Promise<ProviderUpload | 'rejected'>
  dispatch(
    id: string,
    bytes: Buffer,
    mime: string
  ): Promise<'rejected' | 'processing' | 'ready'>
  status(id: string): Promise<'unknown' | 'processing' | 'ready'>
}

/** Server-to-server upload with the already persisted provider identity. A lost
 * creation response is reconciled with authenticated GET, never another POST.
 */
export function cloudflareUploadProvider(
  env: NodeJS.ProcessEnv
): ImageUploadProvider {
  const account = z
    .string()
    .regex(/^[a-zA-Z0-9_-]+$/)
    .parse(env.CLOUDFLARE_ACCOUNT_ID)
  const token = z.string().min(1).parse(env.CLOUDFLARE_IMAGES_TOKEN)
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/images/v1`
  const parse = (value: unknown, id: string) => {
    const response = z
      .object({
        success: z.literal(true),
        result: z.object({
          id: z.literal(id),
          draft: z.boolean().optional(),
          uploaded: z.string().optional()
        })
      })
      .parse(value)
    return response.result.draft === true || !response.result.uploaded
      ? ('processing' as const)
      : ('ready' as const)
  }
  return {
    async allocate(id) {
      let value
      try {
        value = await createImageByDirectUpload(id)
      } catch (error) {
        if (error instanceof APIError && error.status !== undefined) {
          const refusal = z
            .object({
              success: z.literal(false),
              result: z.null().optional(),
              errors: z.array(z.object({ code: z.number().int() })).min(1)
            })
            .safeParse(error.error)
          const rejected =
            [400, 401, 403, 422].includes(error.status) && refusal.success
          logger.warn({
            event: 'mcp_image_allocation_failed',
            status: error.status,
            codes: refusal.success
              ? refusal.data.errors.map(({ code }) => code)
              : [],
            outcome: rejected ? 'rejected' : 'unknown'
          })
          if (rejected) return 'rejected'
        }
        throw error
      }
      if (value.id !== id || !value.uploadURL)
        throw new Error('DEPENDENCY_UNAVAILABLE')
      const url = new URL(value.uploadURL)
      if (
        url.protocol !== 'https:' ||
        url.hostname !== 'upload.imagedelivery.net' ||
        url.username ||
        url.password ||
        url.port ||
        url.hash
      )
        throw new Error('DEPENDENCY_UNAVAILABLE')
      return {
        provider: 'cloudflare-images',
        url: value.uploadURL,
        method: 'POST',
        encoding: 'multipart/form-data'
      }
    },
    async dispatch(id, bytes, mime) {
      const body = new FormData()
      body.set('id', id)
      body.set(
        'file',
        new Blob([new Uint8Array(bytes)], { type: mime }),
        'image'
      )
      body.set('requireSignedURLs', 'false')
      const response = await fetch(base, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(30000)
      })
      if (!response.ok) {
        // RFC 9110 sections 15.5.2, 15.5.4, 15.5.14 and 15.5.16 specify
        // refusal before processing. Require the provider's failure envelope;
        // conflicts, timeouts, unknown errors and malformed replies stay unknown.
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
          if (rejection.success) return 'rejected'
        }
        throw new Error('Provider handoff unresolved')
      }
      return parse(await boundedJson(response), id)
    },
    async status(id) {
      const response = await fetch(`${base}/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
      })
      if (response.status === 404) return 'unknown'
      if (!response.ok) throw new Error('Provider status unavailable')
      return parse(await boundedJson(response), id)
    }
  }
}

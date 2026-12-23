import { z } from 'zod'

import { boundedJson } from '@core/yoga/mcp/readContract'

const rejectionEnvelope = z.object({
  success: z.literal(false),
  result: z.null().optional(),
  errors: z.array(z.object({ code: z.number().int() })).min(1)
})

export async function isDefinitiveImageProviderRejection(
  response: Response
): Promise<boolean> {
  if (![401, 403, 413, 415].includes(response.status)) return false
  const value = await boundedJson(new Response(response.body)).catch(
    () => undefined
  )
  return rejectionEnvelope.safeParse(value).success
}

import { createHash } from 'node:crypto'

import { users as User, prisma } from '@core/prisma/analytics/client'

export interface ApiKeyOwner {
  user: User
  /**
   * The team the key is scoped to. Plausible v3 scopes every new key to the
   * team it was made in; keys made before v3 have none.
   */
  teamId: bigint | null
}

export async function getApiKeyOwner(
  apiKey?: string
): Promise<ApiKeyOwner | undefined> {
  if (apiKey == null) return

  const dbApiKey = await prisma.api_keys.findFirst({
    include: { users: true },
    where: { key_prefix: apiKey.slice(0, 6) }
  })

  if (dbApiKey == null || dbApiKey.key_hash !== hash(apiKey)) return

  return { user: dbApiKey.users, teamId: dbApiKey.team_id ?? null }
}

// the follow is a javascript version of the do_hash method in
// lib/plausible/auth/api_key.ex file of the plausible/analytics github repo
// https://github.com/plausible/analytics/blob/v3.2.2/lib/plausible/auth/api_key.ex#L48
function hash(apiKey: string): string {
  return createHash('sha256')
    .update(`${process.env.PLAUSIBLE_SECRET_KEY_BASE}${apiKey}`)
    .digest('hex')
    .toLowerCase()
}

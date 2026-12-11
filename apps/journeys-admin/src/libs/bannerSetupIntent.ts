import { z } from 'zod'

const key = 'nextsteps.bannerSetup'
const intent = z.object({ accountId: z.string(), attemptId: z.string().uuid() })

export function readBannerSetupIntent(
  accountId: string
): z.infer<typeof intent> | null {
  try {
    const stored = intent.safeParse(
      JSON.parse(sessionStorage.getItem(key) ?? 'null')
    )
    if (stored.success && stored.data.accountId === accountId)
      return stored.data
    sessionStorage.removeItem(key)
  } catch {
    // Browsers may disable session storage. Direct setup remains available.
  }
  return null
}
export function saveBannerSetupIntent(
  accountId: string,
  attemptId: string
): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ accountId, attemptId }))
  } catch {
    // Setup is still usable without automatic return navigation.
  }
}
export function clearBannerSetupIntent(
  accountId: string,
  attemptId: string
): void {
  if (readBannerSetupIntent(accountId)?.attemptId !== attemptId) return
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Server consumption still prevents a repeated return.
  }
}

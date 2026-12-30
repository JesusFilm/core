import { User } from 'firebase/auth'

const STORAGE_KEY = 'pendingGuestJourney'

interface PendingGuestJourney {
  journeyId: string
  originalTemplateId: string | null
  guestToken?: string
}

export function setPendingGuestJourney(
  journeyId: string,
  originalTemplateId: string | null
): void {
  try {
    const data: PendingGuestJourney = { journeyId, originalTemplateId }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    // sessionStorage may be unavailable (SSR, private browsing, etc.)
  }
}

/**
 * Keeps the guest's ID token with their pending journey, so the account they
 * sign in to next can take the journey over. Call it before the guest session
 * is replaced; it does nothing when the current user is not a guest.
 */
export async function setPendingGuestToken(guest: User | null): Promise<void> {
  const pending = getPendingGuestJourney()
  if (pending == null || guest?.isAnonymous !== true) return
  try {
    const guestToken = await guest.getIdToken(true)
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...pending, guestToken })
    )
  } catch (error) {
    console.error('[journeyTransfer] could not keep the guest token', error)
  }
}

export function getPendingGuestJourney(): PendingGuestJourney | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (raw == null) return null
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed !== 'object' ||
      parsed == null ||
      typeof (parsed as Record<string, unknown>).journeyId !== 'string'
    ) {
      return null
    }
    const obj = parsed as Record<string, unknown>
    return {
      journeyId: obj.journeyId as string,
      originalTemplateId:
        typeof obj.originalTemplateId === 'string'
          ? obj.originalTemplateId
          : null,
      ...(typeof obj.guestToken === 'string'
        ? { guestToken: obj.guestToken }
        : {})
    }
  } catch {
    return null
  }
}

export function clearPendingGuestJourney(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // sessionStorage may be unavailable
  }
}

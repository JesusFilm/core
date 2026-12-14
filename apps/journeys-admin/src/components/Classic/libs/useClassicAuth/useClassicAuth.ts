import type { User as FirebaseUser } from 'firebase/auth'
import { useEffect, useState } from 'react'

import { User, getFirebaseAuth } from '../../../../libs/auth'

export interface ClassicAuth {
  /** true once Firebase has restored (or failed to restore) the session */
  authReady: boolean
  user: User | null
}

function toClassicUser(firebaseUser: FirebaseUser): User {
  return {
    id: firebaseUser.uid,
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName: firebaseUser.displayName,
    photoURL: firebaseUser.photoURL,
    phoneNumber: firebaseUser.phoneNumber,
    emailVerified: firebaseUser.emailVerified,
    // the Apollo auth link reads a fresh token from Firebase itself, so the
    // classic page never needs this one
    token: '',
    isAnonymous: firebaseUser.isAnonymous,
    providerId: firebaseUser.providerId
  }
}

/**
 * Waits for Firebase to restore the session from local persistence, then
 * reads `currentUser` directly. `useAuth()` is not used because AuthProvider
 * drops the user when `getIdToken()` fails (offline with an expired token),
 * while `currentUser` survives.
 */
export function useClassicAuth(): ClassicAuth {
  const [auth, setAuth] = useState<ClassicAuth>({
    authReady: false,
    user: null
  })

  useEffect(() => {
    let cancelled = false
    const firebaseAuth = getFirebaseAuth()

    void firebaseAuth.authStateReady().then(() => {
      if (cancelled) return
      const { currentUser } = firebaseAuth
      setAuth({
        authReady: true,
        user: currentUser != null ? toClassicUser(currentUser) : null
      })
    })

    return () => {
      cancelled = true
    }
  }, [])

  return auth
}

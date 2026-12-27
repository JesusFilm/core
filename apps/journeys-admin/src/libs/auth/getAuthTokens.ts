import { GetServerSidePropsContext } from 'next'
import { Tokens, getTokensFromObject } from 'next-firebase-auth-edge'

import { allowedHost } from '@core/journeys/ui/allowedHost'
import { isDevHost } from '@core/shared/dev-hosts'

import { User } from './authContext'
import { authConfig } from './config'
import { getLocalRedirect } from './getLocalRedirect'

export function toUser(tokens: Tokens): User {
  const {
    uid,
    email,
    name: displayName,
    picture: photoURL,
    email_verified: emailVerified,
    phone_number: phoneNumber,
    provider_id: providerId
  } = tokens.decodedToken

  return {
    id: uid,
    uid,
    email: email ?? null,
    displayName: displayName ?? null,
    photoURL: photoURL ?? null,
    phoneNumber: phoneNumber ?? null,
    emailVerified: emailVerified ?? false,
    token: tokens.token,
    isAnonymous: tokens.decodedToken.firebase.sign_in_provider === 'anonymous',
    providerId: typeof providerId === 'string' ? providerId : ''
  }
}

export async function getAuthTokens(
  ctx: GetServerSidePropsContext
): Promise<Tokens | null> {
  try {
    return await getTokensFromObject(ctx.req.cookies, authConfig)
  } catch {
    return null
  }
}

export function redirectToLogin(ctx: GetServerSidePropsContext): {
  redirect: { permanent: false; destination: string }
} {
  const url = new URL(ctx.resolvedUrl, 'https://admin.nextstep.is')
  const existingRedirect = url.searchParams.get('redirect')
  const redirectTarget = existingRedirect ?? `${url.pathname}${url.search}`

  return {
    redirect: {
      permanent: false,
      destination: `/users/sign-in?redirect=${encodeURIComponent(redirectTarget)}`
    }
  }
}

const ALLOWED_REDIRECT_HOSTS = ['admin.nextstep.is', 'admin-stage.nextstep.is']

/**
 * In dev, developer hostnames listed in `NEXT_PUBLIC_DEV_HOSTS` (Doppler
 * dev config) need to round-trip through the sign-in redirect flow. The
 * secret is only set in dev's Doppler config, so `isDevHost` returns false
 * everywhere else — absence of the secret IS the gate. The host may carry
 * an optional `:port` suffix.
 * See docs/development/tailscale-dev-access.md.
 */
function isDevelopmentHost(host: string): boolean {
  return host === 'localhost:4200' || isDevHost(host.split(':')[0])
}

export function isAllowedRedirectHost(host: string): boolean {
  return allowedHost(host, ALLOWED_REDIRECT_HOSTS) || isDevelopmentHost(host)
}

function getRedirectOrigin({
  headers
}: GetServerSidePropsContext['req']): string | undefined {
  const host = headers.host?.toLowerCase()
  if (host == null) return

  const protocol =
    isDevelopmentHost(host) && headers['x-forwarded-proto'] !== 'https'
      ? 'http'
      : 'https'
  try {
    const url = new URL(`${protocol}://${host}`)
    if (isAllowedRedirectHost(url.host)) return url.origin
  } catch {
    return
  }
}

export function redirectToApp(ctx: GetServerSidePropsContext): {
  redirect: { permanent: false; destination: string }
} {
  const destination = getLocalRedirect(
    ctx.query.redirect,
    getRedirectOrigin(ctx.req)
  )
  return {
    redirect: { permanent: false, destination: destination ?? '/' }
  }
}

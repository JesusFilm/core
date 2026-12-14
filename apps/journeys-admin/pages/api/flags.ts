import { NextApiRequest, NextApiResponse } from 'next'
import { getFirebaseAuth, getTokensFromObject } from 'next-firebase-auth-edge'
import { v4 as uuidv4 } from 'uuid'

import { getLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'

import { authConfig } from '../../src/libs/auth/config'

export type FlagsResponse = Record<string, boolean | undefined>

interface LaunchDarklyUser {
  key: string
  firstName?: string
  email?: string
  anonymous?: boolean
}

interface DecodedUser {
  uid: string
  name?: string
  email?: string
}

async function getDecodedUser(
  req: NextApiRequest
): Promise<DecodedUser | undefined> {
  try {
    const tokens = await getTokensFromObject(req.cookies, authConfig)
    if (tokens != null) return tokens.decodedToken
  } catch {
    // fall through to the bearer token
  }

  const authorization = req.headers.authorization
  if (authorization == null || !authorization.startsWith('Bearer ')) return

  try {
    return await getFirebaseAuth({
      serviceAccount: authConfig.serviceAccount,
      apiKey: authConfig.apiKey
    }).verifyIdToken(authorization.slice('Bearer '.length))
  } catch {
    return undefined
  }
}

function toLaunchDarklyUser(user: DecodedUser | undefined): LaunchDarklyUser {
  if (user == null) return { key: uuidv4(), anonymous: true }

  return {
    key: user.uid,
    firstName: user.name ?? undefined,
    email: user.email ?? undefined
  }
}

/**
 * Feature flags for pages rendered in the browser (the NS classic editor),
 * which have no getServerSideProps to receive them from. Evaluated with the
 * same server LaunchDarkly SDK and user shape as initAndAuthApp.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<FlagsResponse | { error: string }>
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'method not allowed' })
    return
  }

  res.setHeader('Cache-Control', 'private, no-store')

  try {
    const ldUser = toLaunchDarklyUser(await getDecodedUser(req))
    const launchDarklyClient = await getLaunchDarklyClient(ldUser)
    const flags = (
      await launchDarklyClient.allFlagsState(ldUser)
    ).toJSON() as FlagsResponse

    res.status(200).json(flags)
  } catch (error) {
    // the page falls back to the flags it cached on the device
    console.error('Error evaluating feature flags', error)
    res.status(503).json({ error: 'flags unavailable' })
  }
}

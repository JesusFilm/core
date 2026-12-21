import type { LDClient } from '@launchdarkly/node-server-sdk'

import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import {
  type AuthoringFeature,
  type AuthoringTargeting,
  authoringFeature,
  authoringTargeting
} from '@core/yoga/mcp/authoringContract'

export interface AuthoringFeatures {
  evaluate: (
    subject: string,
    targeting?: AuthoringTargeting
  ) => Promise<AuthoringFeature[]>
  close: () => Promise<void>
}

/** No actor decisions or identities survive an evaluation. Only SDK state does. */
export function createAuthoringFeatures(sdkKey?: string): AuthoringFeatures {
  let client: LDClient | undefined
  let starting: Promise<LDClient> | undefined
  let providerHealthy = true
  // Load identity configuration inside the fail-closed boundary too. A broken
  // credential must not throw during module startup or print its raw value.
  let identityClient: Promise<typeof import('./authoringIdentity')> | undefined
  let closed = false
  const getClient = () => {
    if (client && !providerHealthy) {
      client.close()
      client = undefined
      starting = undefined
    }
    starting ??= Promise.resolve().then(async () => {
      if (!sdkKey || closed) throw new Error('Provider unavailable')
      let current: LDClient | undefined
      providerHealthy = true
      const markUnavailable = () => {
        if (client === current) providerHealthy = false
      }
      try {
        current = createLaunchDarklyClient(sdkKey, {
          logger: {
            // The pinned SDK reports retryable stream loss only as a warning,
            // while initialized() and cached flag state remain valid. Latch
            // failures without exposing diagnostics or closing inside its
            // stream callback. The next evaluation needs a fresh initial put.
            error: markUnavailable,
            warn: markUnavailable,
            info: () => undefined,
            debug: () => undefined
          }
        })
        client = current
        current.on('error', markUnavailable)
        await current.waitForInitialization({ timeout: 3 })
        if (client !== current || !providerHealthy || closed)
          throw new Error('Provider unavailable')
        return current
      } catch (error) {
        if (client === current) {
          current?.close()
          client = undefined
          starting = undefined
        }
        throw error
      }
    })
    return starting
  }
  return {
    async evaluate(subject, targeting) {
      try {
        if (closed || !sdkKey) return []
        let user: AuthoringTargeting
        if (targeting !== undefined) {
          user = authoringTargeting.parse(targeting)
          if (user.key !== subject) return []
        } else {
          identityClient ??= import(
            /* webpackChunkName: "mcp-authoring-identity" */ './authoringIdentity'
          )
          const identity = await (await identityClient).auth.getUser(subject)
          if (identity.uid !== subject || identity.disabled) return []
          user = {
            key: identity.uid,
            firstName: identity.displayName,
            email: identity.email
          }
        }
        const sdk = await getClient()
        if (closed || !providerHealthy || !sdk.initialized()) return []
        const state = await sdk.allFlagsState(user)
        if (!state.valid || closed || !providerHealthy || sdk !== client)
          return []
        const flags = state.toJSON() as Record<string, unknown>
        return authoringFeature.options.filter(
          (feature) => flags[feature] === true
        )
      } catch {
        return []
      }
    },
    async close() {
      closed = true
      await starting?.catch(() => undefined)
      client?.close()
    }
  }
}

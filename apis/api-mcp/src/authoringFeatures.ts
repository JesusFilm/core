import type { LDClient } from '@launchdarkly/node-server-sdk'

import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import {
  type AuthoringFeature,
  authoringFeature
} from '@core/yoga/mcp/authoringContract'

export interface AuthoringFeatures {
  evaluate: (subject: string) => Promise<AuthoringFeature[]>
  close: () => Promise<void>
}

/** No actor decisions or identities survive an evaluation. Only SDK state does. */
export function createAuthoringFeatures(sdkKey?: string): AuthoringFeatures {
  let client: LDClient | undefined
  let starting: Promise<LDClient> | undefined
  // Load identity configuration inside the fail-closed boundary too. A broken
  // credential must not throw during module startup or print its raw value.
  let identityClient: Promise<typeof import('./authoringIdentity')> | undefined
  let closed = false
  const getClient = () => {
    starting ??= Promise.resolve().then(async () => {
      if (!sdkKey || closed) throw new Error('Provider unavailable')
      let current: LDClient | undefined
      try {
        current = createLaunchDarklyClient(sdkKey, {
          logger: {
            error: () => undefined,
            warn: () => undefined,
            info: () => undefined,
            debug: () => undefined
          }
        })
        client = current
        const initializedClient = current
        current.on('error', () => {
          if (client !== initializedClient) return
          initializedClient.close()
          client = undefined
          starting = undefined
        })
        await current.waitForInitialization({ timeout: 3 })
        if (client !== current || closed)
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
    async evaluate(subject) {
      try {
        if (closed || !sdkKey) return []
        identityClient ??= import(
          /* webpackChunkName: "mcp-authoring-identity" */ './authoringIdentity'
        )
        const identity = await (await identityClient).auth.getUser(subject)
        if (identity.uid !== subject || identity.disabled) return []
        const user = {
          key: identity.uid,
          firstName: identity.displayName,
          email: identity.email
        }
        const sdk = await getClient()
        if (closed || !sdk.initialized()) return []
        const state = await sdk.allFlagsState(user)
        if (!state.valid || closed || sdk !== client) return []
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

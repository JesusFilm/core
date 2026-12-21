import type { LDClient } from '@launchdarkly/node-server-sdk'
import type { Logger } from 'pino'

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
export function createAuthoringFeatures(
  sdkKey?: string,
  logger?: Pick<Logger, 'info'>
): AuthoringFeatures {
  let client: LDClient | undefined
  let healthy = false
  let closed = false
  let recovery: Promise<LDClient | undefined> | undefined
  let finishRecovery: ((sdk?: LDClient) => void) | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let cancelInitialization: (() => void) | undefined
  let retryMs = 100
  let hasStartedClient = false
  let identityClient: Promise<typeof import('./authoringIdentity')> | undefined

  function scheduleRecovery(delayMs: number): void {
    if (closed || !sdkKey || recovery) return
    recovery = new Promise((resolve) => {
      finishRecovery = resolve
    })
    if (delayMs === 0) {
      void Promise.resolve().then(startClient)
      return
    }
    logger?.info({ event: 'authoring_sdk_retry', retryMs: delayMs })
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      void startClient()
    }, delayMs)
    retryTimer.unref()
  }

  function markUnavailable(current: LDClient): void {
    if (closed || client !== current) return
    if (healthy)
      logger?.info({ event: 'authoring_sdk_stream', outcome: 'unavailable' })
    healthy = false
    cancelInitialization?.()
    scheduleRecovery(0)
  }

  async function startClient(): Promise<void> {
    if (closed || !sdkKey) return
    const startedAt = Date.now()
    const phase = hasStartedClient ? 'recovery' : 'startup'
    hasStartedClient = true
    const finish = finishRecovery!
    let initializationTimer: ReturnType<typeof setTimeout> | undefined
    let removeReadinessListeners: (() => void) | undefined
    let current: LDClient | undefined
    let ready = false
    let initializationInterrupted = false
    try {
      client?.close()
      client = undefined
      healthy = false
      const cancelled = new Promise<false>((resolve) => {
        cancelInitialization = () => {
          clearTimeout(initializationTimer)
          resolve(false)
        }
        initializationTimer = setTimeout(() => resolve(false), 10000)
        initializationTimer.unref()
      })
      const markCurrentUnavailable = () => {
        initializationInterrupted = true
        if (current) markUnavailable(current)
        else cancelInitialization?.()
      }
      current = createLaunchDarklyClient(sdkKey, {
        diagnosticOptOut: true,
        logger: {
          error: markCurrentUnavailable,
          warn: markCurrentUnavailable,
          info: () => undefined,
          debug: () => undefined
        }
      })
      client = current
      current.on('error', markCurrentUnavailable)
      const initializingClient = current
      const initialized = new Promise<boolean>((resolve) => {
        const onReady = () => resolve(true)
        const onFailed = () => resolve(false)
        removeReadinessListeners = () => {
          initializingClient.removeListener('ready', onReady)
          initializingClient.removeListener('failed', onFailed)
        }
        initializingClient.on('ready', onReady)
        initializingClient.on('failed', onFailed)
        if (initializingClient.initialized()) resolve(true)
      })
      ready =
        (await Promise.race([initialized, cancelled])) &&
        !initializationInterrupted &&
        !closed
      healthy = ready
      if (ready) retryMs = 100
    } catch {
      healthy = false
    } finally {
      clearTimeout(initializationTimer)
      removeReadinessListeners?.()
      cancelInitialization = undefined
      if (!ready && client === current) {
        current?.close()
        client = undefined
      }
      logger?.info({
        event: 'authoring_sdk_initialization',
        phase,
        outcome: closed ? 'closed' : ready ? 'ready' : 'unavailable',
        durationMs: Date.now() - startedAt
      })
      recovery = undefined
      finishRecovery = undefined
      finish(ready ? current : undefined)
      if (!ready) {
        scheduleRecovery(retryMs)
        retryMs = Math.min(retryMs * 2, 30000)
      }
    }
  }

  scheduleRecovery(0)
  return {
    async evaluate(subject, targeting) {
      let evaluatingClient: LDClient | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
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
          if (identity.uid !== subject || identity.disabled || closed) return []
          user = {
            key: identity.uid,
            firstName: identity.displayName,
            email: identity.email
          }
        }
        const sdk = recovery
          ? await Promise.race([
              recovery,
              new Promise<undefined>((resolve) => {
                timer = setTimeout(() => resolve(undefined), 3000)
                timer.unref()
              })
            ])
          : client
        if (!sdk || closed || !healthy) return []
        evaluatingClient = sdk
        if (!sdk.initialized()) {
          markUnavailable(sdk)
          return []
        }
        const state = await sdk.allFlagsState(user)
        if (closed || !healthy || sdk !== client) return []
        if (!state.valid) {
          markUnavailable(sdk)
          return []
        }
        const flags = state.toJSON() as Record<string, unknown>
        return authoringFeature.options.filter(
          (feature) => flags[feature] === true
        )
      } catch {
        if (evaluatingClient) markUnavailable(evaluatingClient)
        return []
      } finally {
        clearTimeout(timer)
      }
    },
    async close() {
      if (closed) return
      closed = true
      healthy = false
      clearTimeout(retryTimer)
      cancelInitialization?.()
      finishRecovery?.()
      const current = client
      client = undefined
      current?.close()
    }
  }
}

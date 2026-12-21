import {
  LDClient,
  type LDOptions,
  LDUser,
  init
} from '@launchdarkly/node-server-sdk'

const stubClient = {
  waitForInitialization: async () => Promise.resolve(),
  identify: (user: LDUser) => ({}),
  allFlagsState: () => ({
    valid: false,
    allValues: {},
    toJSON: () => ({})
  })
} as unknown as LDClient

const INIT_TIMEOUT_SECONDS = 10

/** A service-owned client, isolated from the web singleton and its lifecycle. */
export function createLaunchDarklyClient(
  sdkKey: string,
  options?: LDOptions
): LDClient {
  return init(sdkKey, options)
}

const globalForLD = globalThis as typeof globalThis & {
  __launchDarklyClient?: LDClient
}

/**
 * This requires the LAUNCH_DARKLY_SDK_KEY environment variable to be set.
 * @returns a LaunchDarkly server-side client as a singleton, or a stub client if initialization fails or times out.
 */
export async function getLaunchDarklyClient(user?: LDUser): Promise<LDClient> {
  if (globalForLD.__launchDarklyClient == null) {
    globalForLD.__launchDarklyClient = init(
      process.env.LAUNCH_DARKLY_SDK_KEY ?? ''
    )
  }
  const launchDarklyClient = globalForLD.__launchDarklyClient

  try {
    await Promise.race([
      launchDarklyClient.waitForInitialization({
        timeout: INIT_TIMEOUT_SECONDS
      }),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('LaunchDarkly initialization timeout')),
          INIT_TIMEOUT_SECONDS * 1000
        )
      )
    ])

    if (user != null) await launchDarklyClient.identify(user)

    return launchDarklyClient
  } catch (error) {
    console.warn(
      'LaunchDarkly client initiation failed or timed out, using stub client:',
      error
    )
    globalForLD.__launchDarklyClient = undefined

    return stubClient
  }
}

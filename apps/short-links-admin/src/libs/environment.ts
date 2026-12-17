import { env } from '../env'

const PRODUCTION_GATEWAY_URL = 'https://api-gateway.central.jesusfilm.org/'
const STAGE_GATEWAY_HOSTNAME = 'api-gateway.stage.central.jesusfilm.org'

export const ENVIRONMENT_BANNER_HEIGHT = 38

function gatewayHostname(gatewayUrl: string | undefined): string | null {
  if (gatewayUrl == null || !URL.canParse(gatewayUrl)) return null
  return new URL(gatewayUrl).hostname
}

export function isProductionEnvironment(
  gatewayUrl: string | undefined = env.NEXT_PUBLIC_GATEWAY_URL
): boolean {
  return gatewayUrl === PRODUCTION_GATEWAY_URL
}

export function isStagingEnvironment(
  gatewayUrl: string | undefined = env.NEXT_PUBLIC_GATEWAY_URL
): boolean {
  const hostname = gatewayHostname(gatewayUrl)
  return (
    hostname === STAGE_GATEWAY_HOSTNAME ||
    hostname?.endsWith('.stage.central.jesusfilm.org') === true
  )
}

export function shouldShowEnvironmentBanner(
  gatewayUrl: string | undefined = env.NEXT_PUBLIC_GATEWAY_URL
): boolean {
  return isStagingEnvironment(gatewayUrl)
}

export function getEnvironmentBannerHeight(
  gatewayUrl: string | undefined = env.NEXT_PUBLIC_GATEWAY_URL
): number {
  return shouldShowEnvironmentBanner(gatewayUrl) ? ENVIRONMENT_BANNER_HEIGHT : 0
}

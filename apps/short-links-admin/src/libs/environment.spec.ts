import {
  ENVIRONMENT_BANNER_HEIGHT,
  getEnvironmentBannerHeight,
  isProductionEnvironment,
  isStagingEnvironment,
  shouldShowEnvironmentBanner
} from './environment'

describe('environment', () => {
  it('recognises the stage gateway by hostname', () => {
    const gatewayUrl = 'https://api-gateway.stage.central.jesusfilm.org/'

    expect(isStagingEnvironment(gatewayUrl)).toBe(true)
    expect(isProductionEnvironment(gatewayUrl)).toBe(false)
    expect(shouldShowEnvironmentBanner(gatewayUrl)).toBe(true)
    expect(getEnvironmentBannerHeight(gatewayUrl)).toBe(
      ENVIRONMENT_BANNER_HEIGHT
    )
  })

  it('does not treat a stage hostname elsewhere in the URL as stage', () => {
    const gatewayUrl =
      'https://evil.example.com/?next=https://api-gateway.stage.central.jesusfilm.org/'

    expect(isStagingEnvironment(gatewayUrl)).toBe(false)
    expect(getEnvironmentBannerHeight(gatewayUrl)).toBe(0)
  })

  it('recognises production and shows no banner', () => {
    const gatewayUrl = 'https://api-gateway.central.jesusfilm.org/'

    expect(isProductionEnvironment(gatewayUrl)).toBe(true)
    expect(isStagingEnvironment(gatewayUrl)).toBe(false)
    expect(shouldShowEnvironmentBanner(gatewayUrl)).toBe(false)
  })
})

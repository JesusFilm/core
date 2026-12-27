import { GetServerSidePropsContext } from 'next'

import { isAllowedRedirectHost, redirectToApp } from './getAuthTokens'

describe('isAllowedRedirectHost', () => {
  const originalEnv = process.env
  const DEV_HOSTS_JSON = JSON.stringify({
    siyang: 'tailscale-dev-siyang.taila2a609.ts.net'
  })

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.NEXT_PUBLIC_DEV_HOSTS
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('allows known hosts regardless of NEXT_PUBLIC_DEV_HOSTS', () => {
    expect(isAllowedRedirectHost('localhost:4200')).toBe(true)
    expect(isAllowedRedirectHost('admin.nextstep.is')).toBe(true)
    expect(isAllowedRedirectHost('admin-stage.nextstep.is')).toBe(true)
  })

  it('allows a host listed in NEXT_PUBLIC_DEV_HOSTS', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = DEV_HOSTS_JSON
    expect(
      isAllowedRedirectHost('tailscale-dev-siyang.taila2a609.ts.net:4200')
    ).toBe(true)
  })

  it('rejects a dev host when NEXT_PUBLIC_DEV_HOSTS is unset (no dev relaxation)', () => {
    expect(
      isAllowedRedirectHost('tailscale-dev-siyang.taila2a609.ts.net:4200')
    ).toBe(false)
  })

  it('rejects a dev host when NEXT_PUBLIC_DEV_HOSTS is empty', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = ''
    expect(
      isAllowedRedirectHost('tailscale-dev-siyang.taila2a609.ts.net:4200')
    ).toBe(false)
  })

  it('rejects a dev host when NEXT_PUBLIC_DEV_HOSTS is malformed JSON', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = '{not valid json'
    expect(
      isAllowedRedirectHost('tailscale-dev-siyang.taila2a609.ts.net:4200')
    ).toBe(false)
  })

  it('rejects unknown hosts even when NEXT_PUBLIC_DEV_HOSTS is set', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = DEV_HOSTS_JSON
    expect(isAllowedRedirectHost('attacker.example.com')).toBe(false)
  })

  it('rejects spoofed hosts not present in NEXT_PUBLIC_DEV_HOSTS', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = DEV_HOSTS_JSON
    expect(isAllowedRedirectHost('tailscale-evil.attacker.com')).toBe(false)
    expect(isAllowedRedirectHost('tailscale-evil.attacker.com:4200')).toBe(
      false
    )
  })
})

describe('redirectToApp', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.NEXT_PUBLIC_DEV_HOSTS
  })

  afterEach(() => {
    process.env = originalEnv
  })

  function buildCtx(
    redirect: string | string[] | undefined,
    host = 'admin.nextstep.is',
    protocol = 'https'
  ): GetServerSidePropsContext {
    return {
      req: { headers: { host, 'x-forwarded-proto': protocol } },
      query: redirect != null ? { redirect } : {}
    } as unknown as GetServerSidePropsContext
  }

  it('redirects to relative paths verbatim', () => {
    const result = redirectToApp(buildCtx('/journeys/abc'))
    expect(result.redirect.destination).toBe('/journeys/abc')
  })

  it('preserves encoded query values and fragments through normalization', () => {
    const destination = '/journeys/abc?title=A%26B%23C&path=%2Fone#step'
    const result = redirectToApp(buildCtx('/teams/..' + destination))
    expect(result.redirect.destination).toBe(destination)
  })

  it.each([
    'https://admin-stage.nextstep.is/',
    'http://admin.nextstep.is/',
    'https://admin.nextstep.is:444/',
    'https://member@admin.nextstep.is/',
    'https://outside.example/',
    '/\\outside.example',
    '/one/..//outside.example',
    '/%2Foutside.example',
    '/%5Coutside.example',
    '/%zz',
    'https://['
  ])('falls back to the dashboard for invalid or non-local %s', (value) => {
    expect(redirectToApp(buildCtx(value)).redirect.destination).toBe('/')
  })

  it.each(['outside.example', '[', ''])(
    'only accepts paths for an unknown or invalid host %s',
    (host) => {
      expect(
        redirectToApp(buildCtx('/templates', host)).redirect.destination
      ).toBe('/templates')
      expect(
        redirectToApp(buildCtx('https://admin.nextstep.is/templates', host))
          .redirect.destination
      ).toBe('/')
    }
  )

  it('ignores repeated destinations', () => {
    const result = redirectToApp(buildCtx(['/templates', '/reports']))
    expect(result.redirect.destination).toBe('/')
  })

  it.each([
    ['admin-stage.nextstep.is', 'https'],
    ['admin.nextstep.is:443', 'https'],
    ['journeys-admin-preview-jesusfilm.vercel.app', 'https'],
    ['localhost:4200', 'http'],
    ['localhost:4200', 'https']
  ])('keeps same-origin returns on %s local', (host, protocol) => {
    const path = '/templates/abc/quick?newAccount=true#start'
    const ctx = buildCtx(`${protocol}://${host}${path}`, host, protocol)
    expect(redirectToApp(ctx).redirect.destination).toBe(path)
  })

  it('rejects protocol-relative paths', () => {
    const result = redirectToApp(buildCtx('//evil.example.com/'))
    expect(result.redirect.destination).toBe('/')
  })

  it('allows absolute URL to admin.nextstep.is', () => {
    const result = redirectToApp(buildCtx('https://admin.nextstep.is/dash'))
    expect(result.redirect.destination).toBe('/dash')
  })

  it('allows absolute URL to a host listed in NEXT_PUBLIC_DEV_HOSTS', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = JSON.stringify({
      siyang: 'tailscale-dev-siyang.taila2a609.ts.net'
    })
    const result = redirectToApp(
      buildCtx(
        'http://tailscale-dev-siyang.taila2a609.ts.net:4200/journeys/abc',
        'tailscale-dev-siyang.taila2a609.ts.net:4200',
        'http'
      )
    )
    expect(result.redirect.destination).toBe('/journeys/abc')
  })

  it('normalizes the default port for configured development hosts', () => {
    process.env.NEXT_PUBLIC_DEV_HOSTS = JSON.stringify({ local: 'dev.example' })
    const ctx = buildCtx(
      'http://dev.example/templates',
      'dev.example:80',
      'http'
    )
    expect(redirectToApp(ctx).redirect.destination).toBe('/templates')
  })

  it('rejects absolute URL to a dev host when NEXT_PUBLIC_DEV_HOSTS is unset', () => {
    const result = redirectToApp(
      buildCtx(
        'http://tailscale-dev-siyang.taila2a609.ts.net:4200/journeys/abc',
        'tailscale-dev-siyang.taila2a609.ts.net:4200',
        'http'
      )
    )
    expect(result.redirect.destination).toBe('/')
  })

  it('defaults to / when redirect param is absent', () => {
    const result = redirectToApp(buildCtx(undefined))
    expect(result.redirect.destination).toBe('/')
  })

  it('defaults to / when redirect param is malformed', () => {
    const result = redirectToApp(buildCtx('not a url'))
    expect(result.redirect.destination).toBe('/')
  })
})

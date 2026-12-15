import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)'
  ]
}

const ARCLIGHT_ORIGIN_BY_HOSTNAME = new Map<string, string>([
  ['arc.gt', 'https://api.arclight.org'],
  ['core.arc.gt', 'https://api.arclight.org'],
  ['stg.arc.gt', 'https://core-stage.arclight.org']
])

export function proxy(request: NextRequest) {
  const hostname = request.nextUrl.hostname
  const pathname = request.nextUrl.pathname

  const origin = ARCLIGHT_ORIGIN_BY_HOSTNAME.get(hostname)

  if (origin != null) {
    const redirectUrl = `${origin}${pathname}${request.nextUrl.search}`
    const response = NextResponse.redirect(redirectUrl, 302)
    response.headers.set('Access-Control-Allow-Origin', '*')
    response.headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS')
    response.headers.set('Access-Control-Allow-Headers', '*')
    response.headers.set('Access-Control-Expose-Headers', '*')
    return response
  }

  const url = new URL(`/${hostname}${pathname}`, request.url)
  return NextResponse.rewrite(url)
}

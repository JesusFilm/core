const { test } = require('@playwright/test')
const { JSDOM } = require('jsdom')

const home = 'https://www.jesusfilm.org/watch'
const allowedOrigins = new Set([
  'https://www.jesusfilm.org',
  'https://jesusfilm.org'
])
const redirectCodes = new Set([301, 302, 303, 307, 308])
const transportError =
  /\b(ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID)\b|socket hang up|request timed out after \d+ms|certificate has expired/i

function unavailable(reason) {
  throw new Error('WATCH_HOME_UNUSABLE ' + reason)
}

function hasErrorShell(html) {
  const doc = JSDOM.fragment(html)
  for (const node of doc.querySelectorAll(
    'template,script,style,noscript,[hidden],[aria-hidden="true" i],.hidden'
  ))
    node.remove()
  for (const node of doc.querySelectorAll('[style]')) {
    if (node.style?.display === 'none' || node.style?.visibility === 'hidden')
      node.remove()
  }
  const mains = doc.querySelectorAll('main,[role="main"]')
  if (mains.length !== 1) return false
  return /^Failed to load experience: An unexpected error occurred\.?$/i.test(
    mains[0].textContent.replace(/\s+/g, ' ').trim()
  )
}

test('public Watch homepage is reachable', async ({ request }) => {
  let url = new URL(home)
  const seen = new Set()
  const deadline = Date.now() + 10_000
  for (;;) {
    if (seen.has(url.href) || seen.size > 5)
      unavailable('redirect loop or limit')
    seen.add(url.href)
    const timeout = deadline - Date.now()
    if (timeout <= 0) unavailable('request deadline')
    let response
    try {
      response = await request.get(url.href, {
        headers: { Accept: 'text/html', 'Accept-Language': 'en' },
        maxRedirects: 0,
        timeout,
        failOnStatusCode: false
      })
    } catch (error) {
      if (transportError.test(String(error))) unavailable('transport')
      throw new Error('WATCH_PROBE_INDETERMINATE request')
    }
    try {
      const status = response.status()
      const headers = response.headers()
      if (redirectCodes.has(status)) {
        if (!headers.location || !URL.canParse(headers.location, url))
          unavailable('invalid redirect')
        url = new URL(headers.location, url)
        url.hash = ''
        if (
          url.username ||
          url.password ||
          !allowedOrigins.has(url.origin) ||
          !/^\/watch\/?$/.test(url.pathname)
        )
          unavailable('redirect away from HTTPS Watch homepage')
        continue
      }
      if (status >= 500 && status <= 599) unavailable('HTTP ' + status)
      if (
        status !== 200 ||
        !/^text\/html(?:\s*;|$)/i.test(headers['content-type'] || '')
      ) {
        throw new Error('WATCH_PROBE_INDETERMINATE terminal response ' + status)
      }
      const html = await response.text()
      if (!html.trim()) throw new Error('WATCH_PROBE_INDETERMINATE empty body')
      if (hasErrorShell(html)) unavailable('branded error shell')
      return
    } finally {
      await response.dispose()
    }
  }
})

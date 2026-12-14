const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')

const home = 'https://www.jesusfilm.org/watch'
const shellText = 'Failed to load experience: An unexpected error occurred.'
const shell =
  '<main><p>Failed to load experience: <!-- -->An unexpected error occurred.</p></main>'
const healthy = '<main><h1>Watch</h1></main>'
const html = (body, status = 200) => ({ body, status })
const redirect = (location, status = 302) => ({ location, status })
let probe
runInNewContext(readFileSync(join(__dirname, 'homepage.api.js'), 'utf8'), {
  URL,
  require(name) {
    if (name === '@playwright/test')
      return {
        test: (_, callback) => {
          probe = callback
        }
      }
    assert.equal(name, 'jsdom')
    return require(name)
  }
})

const cases = [
  ['healthy', [html(healthy)]],
  [
    'renamed Discover selector',
    [
      html(
        '<main><button data-testid="NavigationListItemProjects">Projects</button></main>'
      )
    ]
  ],
  [
    'editorial copy and missing embed',
    [html('<article>New wording</article>')]
  ],
  [
    'stale Mux title and broken film route',
    [
      html(
        healthy +
          '<video src="https://stream.mux.com/stale.m3u8"></video><a href="/watch/gone">Film</a>'
      )
    ]
  ],
  [
    'translation bundle',
    [html(healthy + '<script>' + JSON.stringify(shellText) + '</script>')]
  ],
  ['hidden shell', [html('<aside hidden>' + shell + '</aside>' + healthy)]],
  [
    'inline-styled hidden shell',
    [html('<aside style="display:none">' + shell + '</aside>' + healthy)]
  ],
  [
    'partial page failure',
    [
      html(
        '<main><p>' + shellText + '</p><article>Working home</article></main>'
      )
    ]
  ],
  ['branded shell', [html(shell)], 'WATCH_HOME_UNUSABLE branded error shell'],
  [
    'branded shell, changed markup',
    [html('<section role="main"><span>' + shellText + '</span></section>')],
    'WATCH_HOME_UNUSABLE branded error shell'
  ],
  [
    'relative redirect to healthy terminal',
    [redirect('/watch/'), html(healthy)]
  ],
  [
    'two redirects ending in a shell',
    [
      redirect('/watch/'),
      redirect('https://jesusfilm.org/watch', 308),
      html(shell)
    ],
    'WATCH_HOME_UNUSABLE branded error shell'
  ],
  [
    'redirect to terminal 503',
    [redirect('/watch/'), html('', 503)],
    'WATCH_HOME_UNUSABLE HTTP 503'
  ],
  [
    'redirect loop',
    [redirect('/watch/'), redirect('/watch')],
    'WATCH_HOME_UNUSABLE redirect loop'
  ],
  [
    'six redirects',
    Array.from({ length: 6 }, (_, i) => redirect('?n=' + i)),
    'WATCH_HOME_UNUSABLE redirect loop or limit'
  ],
  [
    'no redirect target',
    [redirect('')],
    'WATCH_HOME_UNUSABLE invalid redirect'
  ],
  [
    'HTTPS downgrade',
    [redirect('http://www.jesusfilm.org/watch')],
    'WATCH_HOME_UNUSABLE redirect away'
  ],
  [
    'homepage redirected to a title',
    [redirect('/watch/jesus.html')],
    'WATCH_HOME_UNUSABLE redirect away'
  ],
  [
    'unexpected host',
    [redirect('https://example.org/watch')],
    'WATCH_HOME_UNUSABLE redirect away'
  ],
  [
    'DNS',
    [new Error('getaddrinfo ENOTFOUND')],
    'WATCH_HOME_UNUSABLE transport'
  ],
  ['TLS', [new Error('CERT_HAS_EXPIRED')], 'WATCH_HOME_UNUSABLE transport'],
  [
    'deadline',
    [new Error('Request timed out after 10000ms')],
    'WATCH_HOME_UNUSABLE transport'
  ],
  [
    'local runner issue',
    [new Error('worker disappeared')],
    'WATCH_PROBE_INDETERMINATE'
  ],
  ['rate limited', [html('slow down', 429)], 'WATCH_PROBE_INDETERMINATE'],
  ['404', [html(shell, 404)], 'WATCH_PROBE_INDETERMINATE'],
  [
    'terminal response is not HTML',
    [{ status: 200, type: 'application/json', body: '{}' }],
    'WATCH_PROBE_INDETERMINATE'
  ],
  ['empty body', [html('')], 'WATCH_PROBE_INDETERMINATE']
]
if (process.env.WATCH_HEALTHY_SNAPSHOT) {
  cases.push([
    'captured healthy homepage',
    [html(readFileSync(process.env.WATCH_HEALTHY_SNAPSHOT, 'utf8'))]
  ])
}
for (const [name, responses, expected] of cases) {
  test(name, async () => {
    let calls = 0
    let disposed = 0
    let expectedUrl = home
    const request = {
      async get(url, options) {
        assert.equal(url, expectedUrl)
        assert.equal(options.maxRedirects, 0)
        assert.ok(options.timeout > 0 && options.timeout <= 10_000)
        const next = responses[calls++]
        assert.ok(next)
        if (next instanceof Error) throw next
        if (next.location) expectedUrl = new URL(next.location, url).href
        return {
          status: () => next.status,
          headers: () => ({
            location: next.location,
            'content-type': next.type || 'text/html; charset=utf-8'
          }),
          text: async () => next.body,
          dispose: async () => {
            disposed++
          }
        }
      }
    }
    if (expected)
      await assert.rejects(probe({ request }), (error) =>
        error.message.startsWith(expected)
      )
    else await probe({ request })
    assert.equal(calls, responses.length)
    assert.equal(
      disposed,
      responses.filter((response) => !(response instanceof Error)).length
    )
  })
}

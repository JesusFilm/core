import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  authorizationRoute,
  canonicalRequestPath
} from '../../apis/api-users/src/authorizationRoutes.ts'

const publicHost = 'auth-nextsteps.stage.central.jesusfilm.org'
const privateHost = 'users-mcp-private.stage.central.jesusfilm.org'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function availablePort() {
  const server = createServer()
  const port = await listen(server)
  await new Promise((resolve) => server.close(resolve))
  return port
}

function send(port, path, method = 'GET', headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: '127.0.0.1', port, path, method, headers },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (data += chunk))
        res.on('end', () => resolve({ status: res.statusCode, data }))
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

test('Users task ingress enforces the application route contract', async (t) => {
  assert.ok(
    process.env.NGINX_BINARY,
    'Set NGINX_BINARY to a local nginx binary'
  )
  assert.ok(
    process.env.MCP_INFRA_TEST_ROOT,
    'Set a task-owned scratch directory'
  )
  const scratch = await mkdtemp(
    join(process.env.MCP_INFRA_TEST_ROOT, 'users-ingress-')
  )
  const backend = createServer((req, res) => {
    const visibility = req.headers.host === publicHost ? 'public' : 'private'
    const path = canonicalRequestPath(req.url)
    const privateProbe =
      visibility === 'private' &&
      ['/.well-known/apollo/server-health', '/health', '/graphql'].includes(
        path
      )
    const route = path && authorizationRoute(path, req.method, visibility)
    res.writeHead(!path ? 400 : privateProbe || route === 'allowed' ? 200 : 404)
    res.end(JSON.stringify({ visibility, headers: req.headers }))
  })
  t.after(() => new Promise((resolve) => backend.close(resolve)))
  const backendPort = await listen(backend)
  const publicPort = await availablePort()
  const privatePort = await availablePort()
  const template = await readFile(
    new URL(
      '../../apis/api-users/infrastructure/authorization.conf.tftpl',
      import.meta.url
    ),
    'utf8'
  )
  const rendered = template
    .replaceAll('${public_host}', publicHost)
    .replaceAll('${private_host}', privateHost)
    .replace('127.0.0.1:4002', `127.0.0.1:${backendPort}`)
    .replace('listen 8080', `listen 127.0.0.1:${publicPort}`)
    .replace('listen 8081', `listen 127.0.0.1:${privatePort}`)
  const config = join(scratch, 'nginx.conf')
  await writeFile(
    config,
    `pid ${scratch}/nginx.pid; error_log stderr crit; events {} http { client_body_temp_path ${scratch}; proxy_temp_path ${scratch}; fastcgi_temp_path ${scratch}; uwsgi_temp_path ${scratch}; scgi_temp_path ${scratch}; ${rendered} }`
  )
  const child = spawn(process.env.NGINX_BINARY, [
    '-p',
    scratch,
    '-c',
    config,
    '-g',
    'daemon off;'
  ])
  let errors = ''
  child.stderr.on('data', (chunk) => (errors += chunk))
  t.after(async () => {
    if (child.exitCode !== null) return
    child.kill('SIGTERM')
    await once(child, 'exit')
  })
  for (let attempt = 0; ; attempt++) {
    try {
      await send(publicPort, '/jwks')
      break
    } catch (error) {
      assert.ok(
        attempt < 50 && child.exitCode === null,
        errors || String(error)
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  const publicCases = [
    ['/.well-known/openid-configuration', 'GET'],
    ['/.well-known/oauth-authorization-server', 'GET'],
    ['/jwks', 'GET'],
    ['/auth', 'GET'],
    ['/auth/abc-123', 'POST'],
    ['/reg', 'POST'],
    ['/token', 'POST'],
    ['/interaction/abc-123', 'GET'],
    ...['details', 'review', 'decision'].map((operation) => [
      `/interaction/abc-123/${operation}`,
      'POST'
    ]),
    ['/connections', 'POST'],
    ...[
      'review',
      'approve',
      'access-options',
      'access-review',
      'access-approve',
      'disconnect',
      'members'
    ].map((operation) => [`/connections/abc-123/${operation}`, 'OPTIONS'])
  ]
  for (const [path, method] of publicCases) {
    assert.equal(authorizationRoute(path, method, 'public'), 'allowed')
    const response = await send(publicPort, path, method, {
      Host: privateHost,
      Forwarded: 'host=untrusted.invalid',
      'X-Forwarded-Host': privateHost
    })
    assert.equal(response.status, 200, `${method} ${path}`)
    const payload = JSON.parse(response.data)
    assert.equal(payload.visibility, 'public')
    assert.equal(payload.headers.host, publicHost)
    assert.equal(payload.headers.forwarded, undefined)
    assert.equal(payload.headers['x-forwarded-host'], undefined)
    assert.equal(payload.headers['x-forwarded-proto'], 'https')
  }
  for (const path of [
    '/graphql',
    '/health',
    '/token/introspection',
    '/internal/reads/exchange',
    '/internal/permissions/begin',
    '/internal/operations',
    '/connections/id/unknown',
    '/auth/id/extra',
    '/auth/%2f../internal/operations'
  ]) {
    assert.ok((await send(publicPort, path, 'POST')).status >= 400, path)
  }
  assert.equal((await send(publicPort, '/token', 'GET')).status, 405)
  assert.equal(
    (await send(publicPort, '/token', 'POST', {}, 'x'.repeat(16385))).status,
    413
  )
  for (const path of [
    '/graphql',
    '/.well-known/apollo/server-health',
    '/internal/reads/exchange',
    '/internal/operations'
  ]) {
    const response = await send(privatePort, path, 'POST', { Host: publicHost })
    assert.equal(response.status, path.includes('server-health') ? 405 : 200)
    if (response.status === 200)
      assert.equal(JSON.parse(response.data).headers.host, privateHost)
  }
  assert.equal(
    (await send(privatePort, '/.well-known/apollo/server-health')).status,
    200
  )
  assert.equal(
    (await send(publicPort, '/.well-known/apollo/server-health')).status,
    200
  )
  assert.equal((await send(privatePort, '/token', 'POST')).status, 404)
})

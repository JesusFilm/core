import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import { internalSignature, signEnvelope } from '@core/yoga/mcp/readContract'

import { createAuthoringAuthority } from './authoringAuthority'
import { createAuthoringFeatures } from './authoringFeatures'

vi.mock('@core/shared/ui/getLaunchDarklyClient', { spy: true })
vi.mock('@core/yoga/firebaseClient', () => ({
  auth: {
    getUser: async (uid: string) => ({ uid, displayName: uid })
  }
}))

describe('MCP authoring provider stream health', () => {
  it.each(['503', 'socket loss', 'stream end'])(
    'denies cached authoring approvals after a warmed SDK loses its stream through %s and recovers with fresh flags',
    async (failure) => {
      const realFactory = (
        await vi.importActual<
          typeof import('@core/shared/ui/getLaunchDarklyClient')
        >('@core/shared/ui/getLaunchDarklyClient')
      ).createLaunchDarklyClient
      let enabled = true
      let available = true
      let warnings = 0
      let rejectedConnections = 0
      const streams = new Set<ServerResponse>()
      const server = createServer((request, response) => {
        if (request.url !== '/all') {
          response.writeHead(404).end()
          return
        }
        if (!available) {
          rejectedConnections += 1
          response.writeHead(503).end()
          return
        }
        response.writeHead(200, { 'Content-Type': 'text/event-stream' })
        response.write(
          `event: put\ndata: ${JSON.stringify({
            path: '/',
            data: {
              flags: {
                aiChatEditor: {
                  key: 'aiChatEditor',
                  version: 1,
                  on: true,
                  variations: [false, true],
                  fallthrough: { variation: enabled ? 1 : 0 }
                }
              },
              segments: {}
            }
          })}\n\n`
        )
        streams.add(response)
        response.on('close', () => streams.delete(response))
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      const clients: ReturnType<typeof createLaunchDarklyClient>[] = []
      vi.mocked(createLaunchDarklyClient).mockImplementation((key, options) => {
        const sdk = realFactory(key, {
          ...options,
          streamUri: url,
          baseUri: url,
          eventsUri: url,
          sendEvents: false,
          diagnosticOptOut: true,
          streamInitialReconnectDelay: 0.01,
          logger: {
            ...options!.logger!,
            warn: (...args) => {
              warnings += 1
              options?.logger?.warn(...args)
            }
          }
        })
        clients.push(sdk)
        return sdk
      })
      const features = createAuthoringFeatures('controlled-local-sdk-key')
      const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
      const config = {
        issuer: 'http://127.0.0.1:4011',
        audience: 'http://127.0.0.1:4000/mcp/reads',
        environment: 'local',
        publicKey: keys.publicKey.export({ format: 'jwk' }),
        internalSecret: 'controlled-stream-health-secret-at-least-32'
      }
      const handler = createAuthoringAuthority(config, features)
      const decide = (phase = 'commit') => {
        const credential = signEnvelope(
          {
            purpose: 'gateway-read',
            issuer: config.issuer,
            audience: config.audience,
            environment: config.environment,
            executorId: randomUUID(),
            subject: 'alice',
            clientId: 'client',
            connectionId: 'connection',
            grantVersion: 1,
            journeyIds: ['journey'],
            mode: 'edit',
            requestId: randomUUID(),
            requestHash: 'a'.repeat(64),
            expiresAt: Date.now() + 60000,
            consentExpiresAt: Date.now() + 60000,
            consentHistoryGeneration: 0,
            scope: 'journeys:edit'
          },
          keys.privateKey.export({ format: 'jwk' })
        )
        const body = JSON.stringify({
          contractVersion: '1',
          environment: 'local',
          journeyId: 'journey',
          expectedRevision: '2',
          planHash: 'b'.repeat(64),
          features: ['aiChatEditor'],
          phase
        })
        return handler(
          new Request('http://127.0.0.1/internal/authoring/decision', {
            method: 'POST',
            headers: {
              'x-mcp-context': credential,
              'x-mcp-signature': internalSignature(
                credential,
                body,
                config.internalSecret
              )
            },
            body
          })
        )
      }
      try {
        expect((await decide('planning')).status).toBe(200)
        expect((await decide()).status).toBe(200)
        const warmed = clients[0]
        available = false
        for (const stream of streams) {
          if (failure === 'socket loss') stream.destroy()
          else stream.end()
        }
        await vi.waitFor(() => expect(warnings).toBeGreaterThan(0))
        if (failure === '503')
          await vi.waitFor(() => expect(rejectedConnections).toBeGreaterThan(0))
        // These stay true in the real SDK even after its provider has failed.
        expect(warmed.initialized()).toBe(true)
        const stale = await warmed.allFlagsState({ key: 'alice' })
        expect(stale.valid).toBe(true)
        expect(stale.toJSON()).toMatchObject({ aiChatEditor: true })
        expect((await decide()).status).toBe(403)
        expect((await decide('planning')).status).toBe(403)
        expect(await features.evaluate('alice')).toEqual([])
        available = true
        enabled = false
        expect(await features.evaluate('alice')).toEqual([])
        expect((await decide()).status).toBe(403)
        // A changed flag arrives on the recovered SDK's live stream.
        for (const stream of streams)
          stream.write(
            `event: patch\ndata: ${JSON.stringify({
              path: '/flags/aiChatEditor',
              data: {
                key: 'aiChatEditor',
                version: 2,
                on: true,
                variations: [false, true],
                fallthrough: { variation: 1 }
              }
            })}\n\n`
          )
        await vi.waitFor(async () => {
          expect(await features.evaluate('alice')).toEqual(['aiChatEditor'])
        })
        expect((await decide()).status).toBe(200)
      } finally {
        await features.close()
        for (const sdk of clients) sdk.close()
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        vi.restoreAllMocks()
      }
    },
    25000
  )
})

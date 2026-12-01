import { generateKeyPairSync } from 'node:crypto'

import type OidcProvider from 'oidc-provider'
import { mockDeep } from 'vitest-mock-extended'

import type { ReadRequest } from '@core/yoga/mcp/readContract'

import type { AuthConfig } from './config'
import type { Identity } from './identity'
import { createReadAuthority } from './reads'
import type { Database } from './store'

const config = {
  AUTH_ISSUER: 'https://auth.example',
  AUTH_ENVIRONMENT: 'local',
  AUTH_AUDIENCE: 'https://mcp.example/mcp',
  AUTH_READ_GATEWAY_AUDIENCE: 'https://gateway.example/mcp/reads',
  AUTH_EXCHANGE_CLIENT_SECRET: 'synthetic-exchange-secret-at-least-32',
  AUTH_READ_OWNER_SECRET: 'synthetic-owner-secret-at-least-32',
  AUTH_JWKS: {
    keys: [
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk'
      })
    ]
  }
} as AuthConfig
const edit = {
  journeyId: 'draft',
  expectedRevision: '1',
  idempotencyKey: 'synthetic-write-key-10794'
}
const requests: ReadRequest[] = [
  {
    tool: 'journey_edit',
    input: {
      ...edit,
      commands: [
        { type: 'typography_set', blockId: 'text', content: 'Denied change' }
      ]
    }
  },
  {
    tool: 'journey_edit',
    input: {
      ...edit,
      commands: [
        {
          type: 'image_set',
          block: { id: 'image' },
          source: { source: 'library', id: 'ready-image' }
        }
      ]
    }
  },
  {
    tool: 'journey_undo',
    input: { ...edit, entryId: '11111111-1111-4111-8111-111111111111' }
  },
  {
    tool: 'journey_redo',
    input: { ...edit, entryId: '11111111-1111-4111-8111-111111111111' }
  },
  {
    tool: 'journey_media_start',
    input: {
      journeyId: 'draft',
      idempotencyKey: 'upload',
      kind: 'image_upload'
    }
  },
  {
    tool: 'journey_media_start',
    input: {
      journeyId: 'draft',
      idempotencyKey: 'generation',
      kind: 'image_generation',
      prompt: 'Synthetic fixture'
    }
  }
]

describe('approved scope at restricted exchange', () => {
  it.each(requests)(
    'denies unapproved capability before effects: $tool',
    async (request) => {
      const db = mockDeep<Database>()
      const find = vi
        .fn()
        .mockResolvedValue({
          grantId: 'grant',
          exp: 1796112300,
          aud: config.AUTH_AUDIENCE,
          scope: 'journeys:read'
        })
      const provider = { AccessToken: { find } } as unknown as OidcProvider
      const exchange = createReadAuthority(config, db, {} as Identity, provider)
      await expect(
        exchange(
          '/internal/reads/exchange',
          `Bearer ${config.AUTH_EXCHANGE_CLIENT_SECRET}`,
          {
            token: 'synthetic-read-token',
            executorId: '11111111-1111-4111-8111-111111111111',
            request
          }
        )
      ).rejects.toThrow('Access denied')
      expect(find).toHaveBeenCalledWith('synthetic-read-token')
      expect(db.agentConnection.findUniqueOrThrow).not.toHaveBeenCalled()
      expect(db.readExecutor.upsert).not.toHaveBeenCalled()
      expect(db.$transaction).not.toHaveBeenCalled()
    }
  )

  it.each(['https://other.example/mcp', config.AUTH_ISSUER])(
    'rejects a token with the wrong audience: %s',
    async (aud) => {
      const db = mockDeep<Database>()
      const provider = {
        AccessToken: {
          find: vi
            .fn()
            .mockResolvedValue({
              grantId: 'grant',
              exp: 1796112300,
              aud,
              scope: 'journeys:read journeys:edit'
            })
        }
      } as unknown as OidcProvider
      const exchange = createReadAuthority(config, db, {} as Identity, provider)
      await expect(
        exchange(
          '/internal/reads/exchange',
          `Bearer ${config.AUTH_EXCHANGE_CLIENT_SECRET}`,
          {
            token: 'synthetic-token',
            executorId: '11111111-1111-4111-8111-111111111111',
            request: requests[0]
          }
        )
      ).rejects.toThrow('Access denied')
      expect(db.$transaction).not.toHaveBeenCalled()
    }
  )
})

import type OidcProvider from 'oidc-provider'
import { z } from 'zod'

import { boundedJson } from '@core/yoga/mcp/readContract'

import type { AuthConfig } from './config'
import type { Identity } from './identity'
import {
  type Database,
  type IdentityEvidence,
  captureGates,
  databaseTime,
  digest,
  lockGates
} from './store'

const receipt = z.object({
  userId: z.string(),
  createdAt: z.string(),
  connectionId: z.string(),
  clientId: z.string(),
  version: z.number(),
  verifiedAt: z.number()
})
const model = 'AgentCompletion'
const freshnessMs = 600000

/** Completion requires an exchanged credential and a real, output-authorized read.
 * Consent persistence and browser-supplied flags never create a receipt.
 */
export function createConnectionCompletion(
  config: AuthConfig,
  db: Database,
  identity: Identity,
  provider: OidcProvider
) {
  return {
    async verify(authorization: string): Promise<{ destination: string }> {
      const bearer = /^Bearer ([^\s]{1,4096})$/.exec(authorization)?.[1]
      const token = bearer ? await provider.AccessToken.find(bearer) : undefined
      const observedAt = await databaseTime(db)
      if (
        !token?.grantId ||
        !token.exp ||
        token.exp * 1000 <= observedAt.getTime() ||
        token.aud !== config.AUTH_AUDIENCE ||
        !token.scope?.split(' ').includes('journeys:read')
      )
        throw new Error('Completion unavailable')
      const connection = await db.userAIAgent.findUnique({
        where: { grantId: token.grantId }
      })
      if (
        !connection ||
        connection.userId !== token.accountId ||
        connection.clientId !== token.clientId ||
        connection.environment !== config.AUTH_ENVIRONMENT ||
        connection.revokedAt ||
        connection.credentialsPending ||
        connection.expiresAt <= observedAt
      )
        throw new Error('Completion unavailable')
      const evidence = {
        userId: connection.userId,
        authTime: connection.firebaseAuthTime,
        createdAt: connection.firebaseCreatedAt
      }
      const gates = await captureGates(db, [
        `account:${connection.userId}`,
        `connection:${connection.id}`
      ])
      await identity.check(evidence)
      const response = await boundedJson(
        await fetch(config.AUTH_AUDIENCE, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
          headers: {
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': '2026-07-28',
            'Mcp-Method': 'tools/call',
            'Mcp-Name': 'journeys_list'
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'journeys_list',
              arguments: { limit: 1 },
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientCapabilities': {},
                'io.modelcontextprotocol/clientInfo': {
                  name: 'nextsteps-connection-verifier',
                  version: '1'
                }
              }
            }
          })
        })
      )
      z.object({
        jsonrpc: z.literal('2.0'),
        id: z.literal(1),
        error: z.never().optional(),
        result: z.object({
          isError: z.literal(false).optional(),
          structuredContent: z.object({
            contractVersion: z.literal('1'),
            journeys: z.array(z.object({ id: z.string() })),
            nextCursor: z.string().nullable()
          })
        })
      }).parse(response)
      await identity.check(evidence)
      await db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${connection.id} FOR SHARE`
        const current = await tx.userAIAgent.findUnique({
          where: { id: connection.id }
        })
        const now = await databaseTime(tx)
        if (
          !current ||
          current.grantId !== connection.grantId ||
          current.version !== connection.version ||
          current.revokedAt ||
          current.expiresAt <= now ||
          token.exp! * 1000 <= now.getTime()
        )
          throw new Error('Completion unavailable')
        // Keep the consumed tombstone until the grant expires. Replaying the same
        // credential cannot recreate a receipt after its ten-minute display window.
        const id = digest(`${connection.grantId}:${connection.version}`)
        await tx.oAuthArtifact.upsert({
          where: { model_id: { model, id } },
          create: {
            model,
            id,
            grantId: connection.grantId,
            expiresAt: connection.expiresAt,
            payload: {
              userId: connection.userId,
              createdAt: connection.firebaseCreatedAt,
              connectionId: connection.id,
              clientId: connection.clientId,
              version: connection.version,
              verifiedAt: now.getTime()
            }
          },
          update: {}
        })
      })
      return { destination: new URL('/agents', config.AUTH_ADMIN_ORIGIN).href }
    },
    // A read leaves receipts pending. Only the loaded connection IDs supplied by
    // Admin are acknowledged; concurrent tabs receive one winning acknowledgement.
    async receipts(
      evidence: IdentityEvidence,
      acknowledgeIds?: string[]
    ): Promise<string[]> {
      await identity.check(evidence)
      const gates = await captureGates(db, [`account:${evidence.userId}`])
      return db.$transaction(async (tx) => {
        await lockGates(tx, gates)
        const now = await databaseTime(tx)
        const records = await tx.oAuthArtifact.findMany({
          where: {
            model,
            consumedAt: null,
            expiresAt: { gt: now },
            AND: [
              { payload: { path: ['userId'], equals: evidence.userId } },
              {
                payload: {
                  path: ['verifiedAt'],
                  gte: now.getTime() - freshnessMs
                }
              }
            ]
          },
          take: 100
        })
        const completed: string[] = []
        for (const record of records) {
          const parsed = receipt.safeParse(record.payload)
          if (!parsed.success) continue
          const data = parsed.data
          if (
            data.userId !== evidence.userId ||
            data.createdAt !== evidence.createdAt ||
            data.verifiedAt > now.getTime() ||
            data.verifiedAt < now.getTime() - freshnessMs
          )
            continue
          await tx.$queryRaw`SELECT id FROM "UserAIAgent" WHERE id = ${data.connectionId} FOR SHARE`
          const connection = await tx.userAIAgent.findUnique({
            where: { id: data.connectionId }
          })
          if (
            !connection ||
            connection.userId !== evidence.userId ||
            connection.firebaseCreatedAt !== evidence.createdAt ||
            connection.clientId !== data.clientId ||
            connection.grantId !== record.grantId ||
            connection.version !== data.version ||
            connection.environment !== config.AUTH_ENVIRONMENT ||
            connection.revokedAt ||
            connection.credentialsPending ||
            connection.expiresAt <= now
          )
            continue
          if (!acknowledgeIds) {
            completed.push(connection.id)
            continue
          }
          if (!acknowledgeIds.includes(connection.id)) continue
          const consumed = await tx.oAuthArtifact.updateMany({
            where: { model, id: record.id, consumedAt: null },
            data: { consumedAt: now }
          })
          if (consumed.count === 1) completed.push(connection.id)
        }
        return completed
      })
    }
  }
}

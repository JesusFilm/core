import type { Prisma } from '@core/prisma/journeys/client'

type JourneySaveSource = 'admin' | 'mcp'

/**
 * Call inside the authorized owning transaction after persisting a direct,
 * eligible content change. The caller owns change detection; revision changes
 * alone cannot establish direct ownership or distinguish lifecycle changes.
 * Source and journey must come from server code, never request attribution.
 */
export async function countJourneySave(
  tx: Prisma.TransactionClient,
  save: {
    journeyId: string
    source: JourneySaveSource
    contentChanged: boolean
  }
): Promise<void> {
  if (!save.contentChanged) return

  // Explicit parameters carry authority only for this call. No session state
  // can leak a source to another transaction on a pooled connection.
  await tx.$executeRaw`
    INSERT INTO "JourneySaveCounts"
      ("journeyId", "adminSaveCount", "mcpSaveCount", "lastTransactionId")
    VALUES (${save.journeyId}, ${save.source === 'admin' ? 1n : 0n},
      ${save.source === 'mcp' ? 1n : 0n}, txid_current())
    ON CONFLICT ("journeyId") DO UPDATE SET
      "adminSaveCount" = "JourneySaveCounts"."adminSaveCount" + EXCLUDED."adminSaveCount",
      "mcpSaveCount" = "JourneySaveCounts"."mcpSaveCount" + EXCLUDED."mcpSaveCount",
      "lastTransactionId" = EXCLUDED."lastTransactionId"
    WHERE "JourneySaveCounts"."lastTransactionId" IS DISTINCT FROM EXCLUDED."lastTransactionId"
  `
}

export async function readJourneySaveCounts(
  tx: Prisma.TransactionClient,
  journeyId: string
): Promise<{ adminSaveCount: bigint; mcpSaveCount: bigint }> {
  const counts = await tx.journeySaveCounts.findUnique({
    where: { journeyId },
    select: { adminSaveCount: true, mcpSaveCount: true }
  })
  return counts ?? { adminSaveCount: 0n, mcpSaveCount: 0n }
}

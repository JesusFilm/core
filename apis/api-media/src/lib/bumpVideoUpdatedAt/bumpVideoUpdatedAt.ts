import { Prisma, prisma } from '@core/prisma/media/client'

/**
 * Marks the given Videos and every ancestor above them as changed, so consumers
 * that sync by `Video.updatedAt` pick them up. Call it after any write that can
 * change what a container offers: variants, parent-child links, publish state.
 * Returns the ids it bumped. Safe against cycles in the parent-child graph.
 */
export async function bumpVideoAndAncestorsUpdatedAt(
  videoIds: readonly string[],
  client: Prisma.TransactionClient = prisma
): Promise<string[]> {
  if (videoIds.length === 0) return []

  // Raw SQL: Prisma cannot walk the relation to arbitrary depth in one query.
  // `updatedAt` has no time zone and Prisma writes it as UTC.
  const rows = await client.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE tree(id) AS (
      SELECT id FROM "Video" WHERE id = ANY(${[...videoIds]})
      UNION
      SELECT p."A" FROM tree
      JOIN "_ParentChild" p ON p."B" = tree.id
    )
    UPDATE "Video" SET "updatedAt" = now() AT TIME ZONE 'UTC'
    WHERE id IN (SELECT id FROM tree)
    RETURNING id`
  return rows.map(({ id }) => id)
}

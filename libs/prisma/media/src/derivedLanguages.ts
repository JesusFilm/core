/**
 * Which languages a Video offers, derived from Variants and parent-child links
 * rather than stored. A Video offers a language when it, or a descendant reached
 * through published children, has a published Variant in it that is not an empty
 * placeholder (`hls = ''` with no Mux video).
 */
import { Prisma, prisma } from './client'

const countsAsVariant = Prisma.sql`v.published AND (v.hls IS NULL OR v.hls <> '' OR v."muxVideoId" IS NOT NULL)`
// The same rule as `countsAsVariant`, for Prisma filters.
const countingVariant = {
  published: true,
  OR: [{ hls: null }, { hls: { not: '' } }, { muxVideoId: { not: null } }]
} satisfies Prisma.VideoVariantWhereInput

/** Always fresh. Every requested id is present, with [] when it has none. */
export async function languagesFor(
  videoIds: readonly string[]
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>(videoIds.map((id) => [id, []]))
  if (videoIds.length === 0) return result

  // Two queries on purpose. Joined into one, Postgres cannot estimate the size
  // of the recursive result, scans or JIT-compiles for it, and takes over
  // 100 ms to answer for a single Video.
  // Raw SQL: Prisma cannot walk the relation to arbitrary depth. UNION (not
  // UNION ALL) drops repeats, so a cycle terminates.
  const tree = await prisma.$queryRaw<Array<{ root: string; id: string }>>`
    WITH RECURSIVE tree(root, id) AS (
      SELECT id, id FROM "Video" WHERE id = ANY(${[...videoIds]})
      UNION
      SELECT t.root, c.id FROM tree t
      JOIN "_ParentChild" p ON p."A" = t.id
      JOIN "Video" c ON c.id = p."B" AND c.published
    )
    SELECT root, id FROM tree`
  if (tree.length === 0) return result

  const rows = await prisma.$queryRaw<
    Array<{ videoId: string; languageIds: string[] }>
  >`
    SELECT v."videoId", array_agg(DISTINCT v."languageId") AS "languageIds"
    FROM "VideoVariant" v
    WHERE v."videoId" = ANY(${[...new Set(tree.map(({ id }) => id))]})
      AND ${countsAsVariant}
    GROUP BY v."videoId"`
  const own = new Map(
    rows.map(({ videoId, languageIds }) => [videoId, languageIds])
  )

  const found = new Map<string, Set<string>>()
  for (const { root, id } of tree) {
    const languages = found.get(root) ?? new Set<string>()
    for (const languageId of own.get(id) ?? []) languages.add(languageId)
    found.set(root, languages)
  }
  for (const [root, languages] of found)
    result.set(
      root,
      [...languages].sort((a, b) => Number(a) - Number(b))
    )
  return result
}

// Ids of every Video offering a language (any of `languageIds` when given):
// walks up from each Video with a counting Variant through published children.
function offeringLanguages(languageIds?: string[]): Prisma.Sql {
  const inLanguages =
    languageIds == null
      ? Prisma.empty
      : Prisma.sql`AND v."languageId" = ANY(${languageIds})`
  return Prisma.sql`
    WITH RECURSIVE up(id) AS (
      SELECT v."videoId" FROM "VideoVariant" v
      WHERE ${countsAsVariant} ${inLanguages}
      UNION
      SELECT p."A" FROM up
      JOIN "Video" c ON c.id = up.id AND c.published
      JOIN "_ParentChild" p ON p."B" = c.id
    )`
}

// Videos offering one of `languageIds` only through a descendant: the ones
// with children, not the catalogue, so few enough to bind.
async function queryInheritingIds(languageIds: string[]): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    ${offeringLanguages(languageIds)}
    SELECT id FROM up WHERE NOT EXISTS (
      SELECT 1 FROM "VideoVariant" v
      WHERE v."videoId" = up.id AND ${countsAsVariant}
        AND v."languageId" = ANY(${languageIds})
    )`
  return rows.map(({ id }) => id)
}

async function queryPublishedIdsWithoutLanguages(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    ${offeringLanguages()}
    SELECT id FROM "Video" WHERE published AND NOT EXISTS (
      SELECT 1 FROM up WHERE up.id = "Video".id
    )`
  return rows.map(({ id }) => id)
}

export const VIDEO_IDS_TTL_MS = 60_000
// Callers pass language ids from public requests, so the key space is open.
const MAX_ENTRIES = 200

const cache = new Map<string, { expiresAt: number; ids: Promise<string[]> }>()

export function clearVideoIdsCache(): void {
  cache.clear()
}

function defaultTtlMs(): number {
  return process.env.NODE_ENV === 'test' ? 0 : VIDEO_IDS_TTL_MS
}

// Cached per process for `ttlMs`, and concurrent callers share one query.
async function cached(
  key: string,
  ttlMs: number,
  query: () => Promise<string[]>
): Promise<string[]> {
  if (ttlMs <= 0) return await query()

  const hit = cache.get(key)
  if (hit != null && hit.expiresAt > Date.now()) return await hit.ids

  if (cache.size >= MAX_ENTRIES) cache.clear()
  const ids = query()
  cache.set(key, { expiresAt: Date.now() + ttlMs, ids })
  // A failed query must not be served again.
  ids.catch(() => cache.delete(key))
  return await ids
}

/**
 * A Video filter matching Videos offering any of `languageIds`. A Video's own
 * Variants are checked in the database; only the Videos inheriting a language
 * from a descendant are bound as ids, since every Video offering a common
 * language is too many to bind. Those ids are cached per process for `ttlMs`,
 * so an inherited language can take that long to show or go.
 */
export async function videosOfferingLanguages(
  languageIds: string[],
  ttlMs: number = defaultTtlMs()
): Promise<Prisma.VideoWhereInput> {
  const inheriting = await cached(
    `inherit:${[...languageIds].sort().join(',')}`,
    ttlMs,
    () => queryInheritingIds(languageIds)
  )
  return {
    OR: [
      {
        variants: {
          some: { ...countingVariant, languageId: { in: languageIds } }
        }
      },
      { id: { in: inheriting } }
    ]
  }
}

/**
 * Ids of published Videos offering no language. For excluding them from a list
 * of published Videos: the set is small, where the Videos that do offer a
 * language are nearly the whole catalogue and too many to bind. Cached like
 * the ids in `videosOfferingLanguages`.
 */
export async function publishedVideoIdsWithoutLanguages(
  ttlMs: number = defaultTtlMs()
): Promise<string[]> {
  return await cached('none', ttlMs, queryPublishedIdsWithoutLanguages)
}

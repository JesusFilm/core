/**
 * Which languages a Video offers, derived from Variants and parent-child links
 * rather than stored. A Video offers a language when it, or a descendant reached
 * through published children, has a published Variant in it that is not an empty
 * placeholder (`hls = ''` with no Mux video).
 */
import { Prisma, prisma } from './client'

const countsAsVariant = Prisma.sql`v.published AND (v.hls IS NULL OR v.hls <> '' OR v."muxVideoId" IS NOT NULL)`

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

async function queryVideoIds(languageIds?: string[]): Promise<string[]> {
  const inLanguages =
    languageIds == null
      ? Prisma.empty
      : Prisma.sql`AND v."languageId" = ANY(${languageIds})`
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE up(id) AS (
      SELECT v."videoId" FROM "VideoVariant" v
      WHERE ${countsAsVariant} ${inLanguages}
      UNION
      SELECT p."A" FROM up
      JOIN "Video" c ON c.id = up.id AND c.published
      JOIN "_ParentChild" p ON p."B" = c.id
    )
    SELECT id FROM up`
  return rows.map(({ id }) => id)
}

export const VIDEO_IDS_TTL_MS = 60_000
// Callers pass language ids from public requests, so the key space is open.
const MAX_ENTRIES = 200

const cache = new Map<string, { expiresAt: number; ids: Promise<string[]> }>()

export function clearVideoIdsCache(): void {
  cache.clear()
}

/**
 * Ids of Videos offering any of `languageIds`, or any language at all when
 * omitted. For list filters. Cached per process for `ttlMs`, and concurrent
 * callers share one query. A new or removed language can take that long to show.
 */
export async function videoIdsWithLanguages(
  languageIds?: string[],
  ttlMs: number = process.env.NODE_ENV === 'test' ? 0 : VIDEO_IDS_TTL_MS
): Promise<string[]> {
  if (ttlMs <= 0) return await queryVideoIds(languageIds)

  const key = languageIds == null ? '*' : [...languageIds].sort().join(',')
  const cached = cache.get(key)
  if (cached != null && cached.expiresAt > Date.now()) return await cached.ids

  if (cache.size >= MAX_ENTRIES) cache.clear()
  const ids = queryVideoIds(languageIds)
  cache.set(key, { expiresAt: Date.now() + ttlMs, ids })
  // A failed query must not be served again.
  ids.catch(() => cache.delete(key))
  return await ids
}

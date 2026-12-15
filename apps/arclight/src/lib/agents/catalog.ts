import { AgentsSource } from './source'

export interface CuratedRoot {
  id: string
  collection: string
}

export const CURATED_ROOTS: CuratedRoot[] = [
  { id: '1_jf-0-0', collection: 'JESUS' },
  { id: '1_wl60-0-0', collection: 'Magdalena' },
  { id: 'GOMattCollection', collection: 'LUMO' },
  { id: 'GOMarkCollection', collection: 'LUMO' },
  { id: 'GOLukeCollection', collection: 'LUMO' },
  { id: 'GOJohnCollection', collection: 'LUMO' }
]

export interface CatalogItem {
  id: string
  collection: string
  parentId: string | null
}

export interface Catalog {
  collections: string[]
  collectionNamed(name: string): string | undefined
  items(): Promise<CatalogItem[]>
  find(id: string): Promise<CatalogItem | undefined>
}

const CATALOG_TTL_MS = 10 * 60 * 1000

function collectionsOf(roots: CuratedRoot[]): string[] {
  return [...new Set(roots.map((root) => root.collection))]
}

export const COLLECTIONS = collectionsOf(CURATED_ROOTS)

export function createCatalog(
  source: Pick<AgentsSource, 'getChildIds'>,
  roots: CuratedRoot[] = CURATED_ROOTS
): Catalog {
  const collections = collectionsOf(roots)
  let cached: { promise: Promise<CatalogItem[]>; loadedAt: number } | null =
    null

  async function load(): Promise<CatalogItem[]> {
    const groups = await Promise.all(
      roots.map(async (root) => {
        const childIds = await source.getChildIds(root.id)
        return [
          { id: root.id, collection: root.collection, parentId: null },
          ...childIds.map((id) => ({
            id,
            collection: root.collection,
            parentId: root.id
          }))
        ]
      })
    )
    const seen = new Set<string>()
    return groups.flat().filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
  }

  function items(): Promise<CatalogItem[]> {
    const now = Date.now()
    if (cached != null && now - cached.loadedAt < CATALOG_TTL_MS) {
      return cached.promise
    }
    const promise = load().catch((error: unknown) => {
      if (cached?.promise === promise) cached = null
      throw error
    })
    cached = { promise, loadedAt: now }
    return promise
  }

  return {
    collections,
    collectionNamed: (name) =>
      collections.find((c) => c.toLowerCase() === name.trim().toLowerCase()),
    items,
    find: async (id) => (await items()).find((item) => item.id === id)
  }
}

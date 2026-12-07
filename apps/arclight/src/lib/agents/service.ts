import { OfferedLanguage, OfferedSet } from './offered'
import {
  AgentsSource,
  BibleCitationRecord,
  ListingRecord,
  LocalizedText,
  MediaRecord,
  SourceError
} from './source'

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

const PLAYER_URL =
  process.env.AGENTS_PLAYER_URL ?? 'https://api.arclight.org/videoPlayerUrl'
const MP4_QUALITIES = ['low', 'sd', 'high', 'fhd']
const PAGE_MAX = 50
const PAGE_DEFAULT = 20
const DEFAULT_LANGUAGE = 'en'
const COLLECTION_TYPE = 'collection'

export const TERMS = {
  attribution: 'Video from Jesus Film Project® — jesusfilm.org',
  url: 'https://www.jesusfilm.org/terms/'
}

export type Language = OfferedLanguage

export interface ParentRef {
  id: string
  title: string | null
}

export interface ChildEntry {
  id: string
  title: string
  durationSeconds: number | null
  imageUrl: string | null
  order: number
  type: string
}

export interface ChildrenPage {
  childrenCount: number
  omittedChildren: number
  children: ChildEntry[]
  nextCursor: string | null
}

export interface SearchResult {
  id: string
  type: string
  collection: string
  parent: ParentRef | null
  title: string
  durationSeconds: number | null
  imageUrl: string | null
}

export interface SearchResponse {
  language: Language
  query: string
  total: number
  results: SearchResult[]
  nextCursor: string | null
}

export interface VideoMedia {
  durationSeconds: number
  embed: { url: string; html: string }
  hls: string | null
  mp4: Array<{
    quality: string
    width: number
    height: number
    sizeInBytes: number
    url: string
  }>
  shareUrl: string | null
}

export interface Video {
  id: string
  type: string
  collection: string
  language: Language
  languages: string[]
  parent: ParentRef | null
  title: string
  description: string
  snippet: string | null
  studyQuestions: string[]
  bibleCitations: Array<{ book: string; osisId: string; reference: string }>
  imageUrl: string | null
  media: VideoMedia | null
  hint?: string
  childrenCount: number
  omittedChildren: number
  children: ChildEntry[]
  childrenNextCursor: string | null
  untranslated: string[]
  terms: typeof TERMS
}

export interface VideoChildren extends ChildrenPage {
  id: string
  language: Language
}

export type AgentsErrorCode =
  | 'video_not_found'
  | 'not_offered'
  | 'bad_request'
  | 'upstream_error'

export class AgentsError extends Error {
  constructor(
    readonly code: AgentsErrorCode,
    readonly status: 400 | 404 | 502,
    message: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message)
  }

  toJSON(): Record<string, unknown> {
    return { error: this.code, message: this.message, ...this.details }
  }
}

interface CatalogItem {
  id: string
  collection: string
  parentId: string | null
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function forLanguage(texts: LocalizedText[], languageId: string): string[] {
  return texts.filter((t) => t.languageId === languageId).map((t) => t.value)
}

function formatReference(citation: BibleCitationRecord, book: string): string {
  const start =
    citation.verseStart != null
      ? `${citation.chapterStart}:${citation.verseStart}`
      : `${citation.chapterStart}`
  if (citation.chapterEnd == null && citation.verseEnd == null)
    return `${book} ${start}`
  const endChapter = citation.chapterEnd ?? citation.chapterStart
  const end =
    endChapter === citation.chapterStart
      ? `${citation.verseEnd ?? ''}`
      : `${endChapter}${citation.verseEnd != null ? `:${citation.verseEnd}` : ''}`
  return end === '' ? `${book} ${start}` : `${book} ${start}-${end}`
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function embedFor(variantId: string, title: string): VideoMedia['embed'] {
  const url = `${PLAYER_URL}?refId=${encodeURIComponent(variantId)}`
  const html = `<div style="position:relative;width:100%;padding-top:56.25%"><iframe src="${url}" title="${escapeAttribute(title)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>`
  return { url, html }
}

function isTranslated(media: MediaRecord, languageId: string): boolean {
  return (
    forLanguage(media.title, languageId).length > 0 &&
    forLanguage(media.description, languageId).length > 0
  )
}

function isOfferedListing(record: ListingRecord | undefined): boolean {
  return (
    record?.title != null && record.hasDescription && record.variant != null
  )
}

function durationOf(record: ListingRecord): number | null {
  if (record.label === COLLECTION_TYPE || record.variant == null) return null
  return Math.round(record.variant.durationMs / 1000)
}

function videoLanguages(
  media: MediaRecord,
  offered: OfferedLanguage[]
): OfferedLanguage[] {
  return offered.filter((language) =>
    media.variantLanguages.some(
      (v) => v.code === language.bcp47 && isTranslated(media, v.id)
    )
  )
}

function pageSize(limit: number | undefined): number {
  return Math.min(Math.max(1, Math.floor(limit ?? PAGE_DEFAULT)), PAGE_MAX)
}

function parseCursor(cursor: string | undefined): number {
  if (cursor == null || cursor === '') return 0
  const offset = Number(cursor)
  if (/^\d+$/.test(cursor) && Number.isSafeInteger(offset)) return offset
  throw new AgentsError('bad_request', 400, `Invalid cursor "${cursor}".`)
}

function languageCode(language: string | undefined): string {
  const code = (language ?? '').trim().toLowerCase()
  return code === '' ? DEFAULT_LANGUAGE : code
}

function notOffered(
  code: string,
  languages: OfferedLanguage[],
  videoId?: string
): AgentsError {
  const message =
    videoId == null
      ? `Language "${code}" is not offered.`
      : `Video "${videoId}" is not offered in "${code}".`
  return new AgentsError(
    'not_offered',
    404,
    `${message} Retry with one of languages.`,
    {
      ...(videoId == null ? {} : { videoId }),
      language: code,
      languages: languages.map((l) => l.bcp47)
    }
  )
}

export const COLLECTIONS = ['JESUS', 'Magdalena', 'LUMO'] as const

export interface SearchInput {
  language?: string
  query?: string
  collection?: string
  limit?: number
  cursor?: string
}

export interface ChildrenInput {
  language?: string
  limit?: number
  cursor?: string
}

export interface AgentsService {
  search(input: SearchInput): Promise<SearchResponse>
  getVideo(id: string, language?: string): Promise<Video>
  listChildren(id: string, input: ChildrenInput): Promise<VideoChildren>
  listVideoLanguages(id: string): Promise<Language[]>
  listLanguages(): Promise<Language[]>
}

// Matches the gateway response cache, so new curated children appear once
// the gateway would serve them.
const CATALOG_TTL_MS = 10 * 60 * 1000

export function createAgentsService(
  source: AgentsSource,
  offeredSet: OfferedSet,
  roots: CuratedRoot[] = CURATED_ROOTS
): AgentsService {
  let cachedCatalog: {
    promise: Promise<CatalogItem[]>
    loadedAt: number
  } | null = null

  async function guard<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action()
    } catch (error) {
      if (error instanceof SourceError) {
        throw new AgentsError('upstream_error', 502, error.message)
      }
      throw error
    }
  }

  async function loadCatalog(): Promise<CatalogItem[]> {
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

  function catalog(): Promise<CatalogItem[]> {
    const now = Date.now()
    if (
      cachedCatalog != null &&
      now - cachedCatalog.loadedAt < CATALOG_TTL_MS
    ) {
      return cachedCatalog.promise
    }
    const promise = loadCatalog().catch((error: unknown) => {
      if (cachedCatalog?.promise === promise) cachedCatalog = null
      throw error
    })
    cachedCatalog = { promise, loadedAt: now }
    return promise
  }

  async function offeredListing(
    ids: string[],
    code: string
  ): Promise<Map<string, ListingRecord>> {
    const offered = new Map<string, ListingRecord>()
    if (ids.length === 0) return offered
    for (const language of await source.findLanguages(code)) {
      for (const record of await source.listInLanguage(ids, language.id)) {
        if (!offered.has(record.id) && isOfferedListing(record)) {
          offered.set(record.id, record)
        }
      }
    }
    return offered
  }

  async function offeredEntry(code: string): Promise<OfferedLanguage> {
    const offered = await offeredSet()
    const entry = offered.find((l) => l.bcp47 === code)
    if (entry == null) throw notOffered(code, offered)
    return entry
  }

  async function curatedVideo(
    id: string
  ): Promise<{ item: CatalogItem; media: MediaRecord }> {
    const item = (await catalog()).find((i) => i.id === id)
    const media = item == null ? null : await source.getMedia(id)
    if (item != null && media != null) return { item, media }
    throw new AgentsError(
      'video_not_found',
      404,
      `Video "${id}" is not in the catalog. Use search to find video ids.`,
      { videoId: id }
    )
  }

  async function offeredVideo(
    id: string,
    code: string
  ): Promise<{
    item: CatalogItem
    media: MediaRecord
    entry: OfferedLanguage
    languages: OfferedLanguage[]
    languageId: string
  }> {
    const { item, media } = await curatedVideo(id)
    const languages = videoLanguages(media, await offeredSet())
    const entry = languages.find((l) => l.bcp47 === code)
    const match = media.variantLanguages.find(
      (v) => v.code === code && isTranslated(media, v.id)
    )
    if (entry == null || match == null) throw notOffered(code, languages, id)
    return { item, media, entry, languages, languageId: match.id }
  }

  async function childrenPage(
    id: string,
    code: string,
    offset: number,
    limit: number
  ): Promise<ChildrenPage> {
    const childIds = await source.getChildIds(id)
    const listing = await offeredListing(childIds, code)
    const offered = childIds.flatMap((childId, index): ChildEntry[] => {
      const record = listing.get(childId)
      if (record?.title == null) return []
      return [
        {
          id: childId,
          title: record.title,
          durationSeconds: durationOf(record),
          imageUrl: record.imageUrl,
          order: index + 1,
          type: record.label
        }
      ]
    })
    const end = offset + limit
    return {
      childrenCount: offered.length,
      omittedChildren: childIds.length - offered.length,
      children: offered.slice(offset, end),
      nextCursor: end < offered.length ? String(end) : null
    }
  }

  async function parentRef(
    parentId: string | null,
    code: string
  ): Promise<ParentRef | null> {
    if (parentId == null) return null
    const listing = await offeredListing([parentId], code)
    return { id: parentId, title: listing.get(parentId)?.title ?? null }
  }

  async function search({
    language,
    query = '',
    collection,
    limit,
    cursor
  }: SearchInput): Promise<SearchResponse> {
    const code = languageCode(language)
    const offset = parseCursor(cursor)
    const entry = await offeredEntry(code)

    const wanted = COLLECTIONS.find(
      (c) => c.toLowerCase() === collection?.trim().toLowerCase()
    )
    if (collection != null && collection.trim() !== '' && wanted == null) {
      throw new AgentsError(
        'bad_request',
        400,
        `Unknown collection "${collection}". Use one of ${COLLECTIONS.join(', ')}.`
      )
    }
    const all = await catalog()
    const items = all.filter((i) => wanted == null || i.collection === wanted)
    const listing = await offeredListing(
      all.map((i) => i.id),
      code
    )
    const terms = normalize(query).split(/\s+/).filter(Boolean)

    const matches = items.flatMap((item): SearchResult[] => {
      const record = listing.get(item.id)
      if (record?.title == null) return []
      const title = normalize(record.title)
      if (!terms.every((term) => title.includes(term))) return []
      return [
        {
          id: item.id,
          type: record.label,
          collection: item.collection,
          parent:
            item.parentId == null
              ? null
              : {
                  id: item.parentId,
                  title: listing.get(item.parentId)?.title ?? null
                },
          title: record.title,
          durationSeconds: durationOf(record),
          imageUrl: record.imageUrl
        }
      ]
    })

    const end = offset + pageSize(limit)
    return {
      language: entry,
      query,
      total: matches.length,
      results: matches.slice(offset, end),
      nextCursor: end < matches.length ? String(end) : null
    }
  }

  async function mediaFor(
    media: MediaRecord,
    languageId: string,
    title: string
  ): Promise<VideoMedia | null> {
    if (media.label === COLLECTION_TYPE) return null
    const variant = await source.getVariant(media.id, languageId)
    if (
      variant == null ||
      (variant.hls == null && variant.downloads.length === 0)
    )
      return null
    return {
      durationSeconds: Math.round(variant.durationMs / 1000),
      embed: embedFor(variant.id, title),
      hls: variant.hls,
      mp4: variant.downloadable
        ? variant.downloads
            .filter((d) => MP4_QUALITIES.includes(d.quality))
            .sort((a, b) => a.height - b.height)
        : [],
      shareUrl: variant.shareUrl
    }
  }

  async function getVideo(id: string, language?: string): Promise<Video> {
    const code = languageCode(language)
    const { item, media, entry, languages, languageId } = await offeredVideo(
      id,
      code
    )

    const title = forLanguage(media.title, languageId)[0]
    const snippet = forLanguage(media.snippet, languageId)[0] ?? null
    const studyQuestions = forLanguage(media.studyQuestions, languageId)
    const citations = media.bibleCitations.map((citation) => {
      const book = forLanguage(citation.bookNames, languageId)[0]
      return {
        book: book ?? citation.osisId,
        osisId: citation.osisId,
        reference: formatReference(citation, book ?? citation.osisId),
        translated: book != null
      }
    })
    const [videoMedia, parent, page] = await Promise.all([
      mediaFor(media, languageId, title),
      parentRef(item.parentId, code),
      childrenPage(id, code, 0, PAGE_DEFAULT)
    ])

    return {
      id: media.id,
      type: media.label,
      collection: item.collection,
      language: entry,
      languages: languages.map((l) => l.bcp47),
      parent,
      title,
      description: forLanguage(media.description, languageId)[0],
      snippet,
      studyQuestions,
      bibleCitations: citations.map(({ book, osisId, reference }) => ({
        book,
        osisId,
        reference
      })),
      imageUrl: media.imageUrl,
      media: videoMedia,
      ...(media.label === COLLECTION_TYPE
        ? {
            hint: `No video of its own. Pick one of children, or page through GET /agents/v1/videos/${id}/children?language=${code} (MCP tool: video_children_list).`
          }
        : {}),
      childrenCount: page.childrenCount,
      omittedChildren: page.omittedChildren,
      children: page.children,
      childrenNextCursor: page.nextCursor,
      untranslated: [
        ...(snippet == null ? ['snippet'] : []),
        ...(studyQuestions.length === 0 ? ['studyQuestions'] : []),
        ...(citations.some((c) => !c.translated) ? ['bibleCitations'] : [])
      ],
      terms: TERMS
    }
  }

  async function listChildren(
    id: string,
    { language, limit, cursor }: ChildrenInput
  ): Promise<VideoChildren> {
    const code = languageCode(language)
    const offset = parseCursor(cursor)
    const { entry } = await offeredVideo(id, code)
    const page = await childrenPage(id, code, offset, pageSize(limit))
    return { id, language: entry, ...page }
  }

  async function listVideoLanguages(id: string): Promise<Language[]> {
    const { media } = await curatedVideo(id)
    return videoLanguages(media, await offeredSet())
  }

  return {
    search: (input) => guard(() => search(input)),
    getVideo: (id, language) => guard(() => getVideo(id, language)),
    listChildren: (id, input) => guard(() => listChildren(id, input)),
    listVideoLanguages: (id) => guard(() => listVideoLanguages(id)),
    listLanguages: () => guard(() => offeredSet())
  }
}

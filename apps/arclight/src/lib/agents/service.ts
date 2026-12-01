import { OfferedLanguage, OfferedSet } from './offered'
import {
  AgentsSource,
  BibleCitationRecord,
  LocalizedText,
  MediaRecord,
  SourceError
} from './source'

export const CURATED_ROOTS = [
  { id: '1_jf-0-0', collection: 'JESUS' },
  { id: '1_wl60-0-0', collection: 'Magdalena' },
  { id: 'GOMattCollection', collection: 'LUMO' },
  { id: 'GOMarkCollection', collection: 'LUMO' },
  { id: 'GOLukeCollection', collection: 'LUMO' },
  { id: 'GOJohnCollection', collection: 'LUMO' }
] as const

const PLAYER_URL =
  process.env.AGENTS_PLAYER_URL ?? 'https://api.arclight.org/videoPlayerUrl'
const MP4_QUALITIES = ['low', 'sd', 'high', 'fhd']
const SEARCH_LIMIT_MAX = 50
const DEFAULT_LANGUAGE = 'en'

export type Language = OfferedLanguage

export interface SearchResult {
  id: string
  kind: string
  collection: string
  parentId: string | null
  title: string
  durationSeconds: number
  imageUrl: string | null
}

export interface SearchResponse {
  language: Language
  query: string
  total: number
  results: SearchResult[]
}

export interface Video {
  id: string
  kind: string
  collection: string
  language: Language
  languages: string[]
  title: string
  description: string
  snippet: string | null
  studyQuestions: string[]
  bibleCitations: Array<{ book: string; osisId: string; reference: string }>
  durationSeconds: number
  imageUrl: string | null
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
  untranslated: string[]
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

function embedFor(variantId: string, title: string): Video['embed'] {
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
}

export interface AgentsService {
  search(input: SearchInput): Promise<SearchResponse>
  getVideo(id: string, language?: string): Promise<Video>
  listVideoLanguages(id: string): Promise<Language[]>
  listLanguages(): Promise<Language[]>
}

export function createAgentsService(
  source: AgentsSource,
  offeredSet: OfferedSet
): AgentsService {
  let catalogPromise: Promise<CatalogItem[]> | null = null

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
      CURATED_ROOTS.map(async (root) => {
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
    catalogPromise ??= loadCatalog().catch((error: unknown) => {
      catalogPromise = null
      throw error
    })
    return catalogPromise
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

  async function search({
    language,
    query = '',
    collection,
    limit = 20
  }: SearchInput): Promise<SearchResponse> {
    const code = languageCode(language)
    const offered = await offeredSet()
    const entry = offered.find((l) => l.bcp47 === code)
    if (entry == null) throw notOffered(code, offered)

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
    const items = (await catalog()).filter(
      (i) => wanted == null || i.collection === wanted
    )
    const ids = items.map((i) => i.id)
    const terms = normalize(query).split(/\s+/).filter(Boolean)

    const matches: SearchResult[] = []
    const seen = new Set<string>()
    for (const candidate of await source.findLanguages(code)) {
      const listing = await source.listInLanguage(ids, candidate.id)
      const byId = new Map(listing.map((l) => [l.id, l]))
      for (const item of items) {
        const record = byId.get(item.id)
        if (
          seen.has(item.id) ||
          record?.title == null ||
          !record.hasDescription ||
          record.variant == null
        )
          continue
        if (
          !terms.every((term) => normalize(record.title ?? '').includes(term))
        )
          continue
        seen.add(item.id)
        matches.push({
          id: item.id,
          kind: record.label,
          collection: item.collection,
          parentId: item.parentId,
          title: record.title,
          durationSeconds: Math.round(record.variant.durationMs / 1000),
          imageUrl: record.imageUrl
        })
      }
    }

    const capped = Math.min(Math.max(1, Math.floor(limit)), SEARCH_LIMIT_MAX)
    return {
      language: entry,
      query,
      total: matches.length,
      results: matches.slice(0, capped)
    }
  }

  async function getVideo(id: string, language?: string): Promise<Video> {
    const code = languageCode(language)
    const { item, media } = await curatedVideo(id)
    const languages = videoLanguages(media, await offeredSet())
    const entry = languages.find((l) => l.bcp47 === code)
    const match = media.variantLanguages.find(
      (v) => v.code === code && isTranslated(media, v.id)
    )
    if (entry == null || match == null) throw notOffered(code, languages, id)

    const variant = await source.getVariant(id, match.id)
    if (variant == null) throw notOffered(code, languages, id)

    const title = forLanguage(media.title, match.id)[0]
    const snippet = forLanguage(media.snippet, match.id)[0] ?? null
    const studyQuestions = forLanguage(media.studyQuestions, match.id)
    const citations = media.bibleCitations.map((citation) => {
      const book = forLanguage(citation.bookNames, match.id)[0]
      return {
        book: book ?? citation.osisId,
        osisId: citation.osisId,
        reference: formatReference(citation, book ?? citation.osisId),
        translated: book != null
      }
    })

    return {
      id: media.id,
      kind: media.label,
      collection: item.collection,
      language: entry,
      languages: languages.map((l) => l.bcp47),
      title,
      description: forLanguage(media.description, match.id)[0],
      snippet,
      studyQuestions,
      bibleCitations: citations.map(({ book, osisId, reference }) => ({
        book,
        osisId,
        reference
      })),
      durationSeconds: Math.round(variant.durationMs / 1000),
      imageUrl: media.imageUrl,
      embed: embedFor(variant.id, title),
      hls: variant.hls,
      mp4: variant.downloadable
        ? variant.downloads
            .filter((d) => MP4_QUALITIES.includes(d.quality))
            .sort((a, b) => a.height - b.height)
        : [],
      shareUrl: variant.shareUrl,
      untranslated: [
        ...(snippet == null ? ['snippet'] : []),
        ...(studyQuestions.length === 0 ? ['studyQuestions'] : []),
        ...(citations.some((c) => !c.translated) ? ['bibleCitations'] : [])
      ]
    }
  }

  async function listVideoLanguages(id: string): Promise<Language[]> {
    const { media } = await curatedVideo(id)
    return videoLanguages(media, await offeredSet())
  }

  return {
    search: (input) => guard(() => search(input)),
    getVideo: (id, language) => guard(() => getVideo(id, language)),
    listVideoLanguages: (id) => guard(() => listVideoLanguages(id)),
    listLanguages: () => guard(() => offeredSet())
  }
}

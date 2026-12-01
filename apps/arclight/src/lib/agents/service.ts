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

export interface Language {
  code: string
  name: string
}

export interface SearchResult {
  mediaId: string
  kind: string
  collection: string
  parentMediaId: string | null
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

export interface Media {
  mediaId: string
  kind: string
  collection: string
  language: Language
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
  | 'media_not_offered'
  | 'language_not_offered'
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
  mediaId: string
  collection: string
  parentMediaId: string | null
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

function embedFor(variantId: string, title: string): Media['embed'] {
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

function offeredLanguages(media: MediaRecord): Language[] {
  const byCode = new Map<string, Language>()
  for (const language of media.variantLanguages) {
    if (byCode.has(language.code) || !isTranslated(media, language.id)) continue
    byCode.set(language.code, { code: language.code, name: language.name })
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code))
}

export const COLLECTIONS = ['JESUS', 'Magdalena', 'LUMO'] as const

export interface SearchInput {
  language: string
  query?: string
  collection?: string
  limit?: number
}

export interface AgentsService {
  search(input: SearchInput): Promise<SearchResponse>
  getMedia(mediaId: string, language: string): Promise<Media>
  listLanguages(mediaId: string): Promise<Language[]>
}

export function createAgentsService(source: AgentsSource): AgentsService {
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
          {
            mediaId: root.id,
            collection: root.collection,
            parentMediaId: null
          },
          ...childIds.map((id) => ({
            mediaId: id,
            collection: root.collection,
            parentMediaId: root.id
          }))
        ]
      })
    )
    const seen = new Set<string>()
    return groups.flat().filter((item) => {
      if (seen.has(item.mediaId)) return false
      seen.add(item.mediaId)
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

  async function curatedItem(mediaId: string): Promise<CatalogItem> {
    const item = (await catalog()).find((i) => i.mediaId === mediaId)
    if (item != null) return item
    throw new AgentsError(
      'media_not_offered',
      404,
      `Media "${mediaId}" is not offered. Use search to find media ids.`,
      { mediaId }
    )
  }

  async function catalogLanguages(): Promise<string[]> {
    const codes = new Set<string>()
    for (const root of CURATED_ROOTS) {
      const media = await source.getMedia(root.id)
      if (media == null) continue
      for (const language of offeredLanguages(media)) codes.add(language.code)
    }
    return [...codes].sort()
  }

  async function search({
    language,
    query = '',
    collection,
    limit = 20
  }: SearchInput): Promise<SearchResponse> {
    const code = language.trim().toLowerCase()
    if (code === '') {
      throw new AgentsError(
        'bad_request',
        400,
        'language is required, e.g. "es".'
      )
    }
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
    const languages = await source.findLanguages(code)
    const terms = normalize(query).split(/\s+/).filter(Boolean)
    const ids = items.map((i) => i.mediaId)

    let offeredLanguage: Language | null = null
    const matches: SearchResult[] = []
    const seen = new Set<string>()
    for (const candidate of languages) {
      const listing = await source.listInLanguage(ids, candidate.id)
      const byId = new Map(listing.map((l) => [l.id, l]))
      for (const item of items) {
        const record = byId.get(item.mediaId)
        if (
          record?.title == null ||
          !record.hasDescription ||
          record.variant == null
        )
          continue
        offeredLanguage ??= { code: candidate.code, name: candidate.name }
        if (seen.has(item.mediaId)) continue
        const title = normalize(record.title)
        if (!terms.every((term) => title.includes(term))) continue
        seen.add(item.mediaId)
        matches.push({
          mediaId: item.mediaId,
          kind: record.label,
          collection: item.collection,
          parentMediaId: item.parentMediaId,
          title: record.title,
          durationSeconds: Math.round(record.variant.durationMs / 1000),
          imageUrl: record.imageUrl
        })
      }
    }

    if (offeredLanguage == null) {
      throw new AgentsError(
        'language_not_offered',
        404,
        `Language "${code}" is not offered. Use one of supportedLanguages.`,
        { language: code, supportedLanguages: await catalogLanguages() }
      )
    }

    const capped = Math.min(Math.max(1, Math.floor(limit)), SEARCH_LIMIT_MAX)
    return {
      language: offeredLanguage,
      query,
      total: matches.length,
      results: matches.slice(0, capped)
    }
  }

  function notOffered(
    mediaId: string,
    code: string,
    reason: 'no_video' | 'not_translated',
    supported: Language[]
  ): AgentsError {
    const why =
      reason === 'no_video'
        ? 'there is no video in that language'
        : 'its title or description is not translated'
    return new AgentsError(
      'language_not_offered',
      404,
      `Media "${mediaId}" is not offered in "${code}": ${why}. Use one of supportedLanguages.`,
      {
        mediaId,
        language: code,
        reason,
        supportedLanguages: supported.map((l) => l.code)
      }
    )
  }

  async function getMedia(mediaId: string, language: string): Promise<Media> {
    const code = language.trim().toLowerCase()
    const item = await curatedItem(mediaId)
    const media = await source.getMedia(mediaId)
    if (media == null) {
      throw new AgentsError(
        'media_not_offered',
        404,
        `Media "${mediaId}" is not offered.`,
        { mediaId }
      )
    }

    const offered = offeredLanguages(media)
    const candidates = media.variantLanguages.filter((l) => l.code === code)
    const match = candidates.find((l) => isTranslated(media, l.id))
    if (match == null) {
      throw notOffered(
        mediaId,
        code,
        candidates.length === 0 ? 'no_video' : 'not_translated',
        offered
      )
    }

    const variant = await source.getVariant(mediaId, match.id)
    if (variant == null) throw notOffered(mediaId, code, 'no_video', offered)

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
      mediaId: media.id,
      kind: media.label,
      collection: item.collection,
      language: { code: match.code, name: match.name },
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

  async function listLanguages(mediaId: string): Promise<Language[]> {
    await curatedItem(mediaId)
    const media = await source.getMedia(mediaId)
    return media == null ? [] : offeredLanguages(media)
  }

  return {
    search: (input) => guard(() => search(input)),
    getMedia: (mediaId, language) => guard(() => getMedia(mediaId, language)),
    listLanguages: (mediaId) => guard(() => listLanguages(mediaId))
  }
}

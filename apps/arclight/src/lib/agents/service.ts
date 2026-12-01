const GATEWAY_URL =
  process.env.AGENTS_GATEWAY_URL ?? 'https://api-gateway.central.jesusfilm.org/'

const CACHE_TTL_MS = 10 * 60 * 1000
const REQUIRED_FIELDS = ['title', 'description'] as const

export interface SupportedLanguage {
  code: string
  name: string
}

export interface Mp4File {
  quality: string
  width: number
  height: number
  sizeInBytes: number
  url: string
}

export interface BibleCitation {
  book: string
  osisId: string
  reference: string
}

export interface Media {
  mediaId: string
  language: SupportedLanguage
  title: string
  description: string
  snippet: string | null
  studyQuestions: string[]
  bibleCitations: BibleCitation[]
  durationSeconds: number
  imageUrl: string | null
  hls: string | null
  shareUrl: string | null
  downloadable: boolean
  mp4: Mp4File[]
  untranslated: string[]
}

export type AgentsErrorCode =
  | 'media_not_found'
  | 'language_not_supported'
  | 'translation_incomplete'
  | 'upstream_error'

export class AgentsError extends Error {
  constructor(
    readonly code: AgentsErrorCode,
    readonly status: 404 | 422 | 502,
    message: string,
    readonly details: {
      mediaId: string
      language?: string
      missing?: string[]
      supportedLanguages?: string[]
    }
  ) {
    super(message)
  }

  toJSON(): Record<string, unknown> {
    return { error: this.code, message: this.message, ...this.details }
  }
}

interface Translation {
  value: string
  language: { id: string }
}

interface LanguageName {
  value: string
  primary: boolean
}

interface CatalogResponse {
  video: {
    id: string
    title: Translation[]
    description: Translation[]
    snippet: Translation[]
    studyQuestions: Translation[]
    bibleCitations: Array<{
      osisId: string
      bibleBook: { name: Translation[] }
      chapterStart: number
      verseStart: number | null
      chapterEnd: number | null
      verseEnd: number | null
    }>
    images: Array<{ videoStill: string | null }>
    variants: Array<{
      language: { id: string; bcp47: string | null; name: LanguageName[] }
    }>
  } | null
}

interface VariantResponse {
  video: {
    variants: Array<{
      hls: string | null
      share: string | null
      lengthInMilliseconds: number
      downloadable: boolean
      downloads: Array<{
        quality: string
        size: number
        height: number
        width: number
        url: string
      }>
    }>
  } | null
}

const CATALOG_QUERY = `
  query AgentsCatalog($id: ID!) {
    video(id: $id) {
      id
      title(primary: false) { value language { id } }
      description(primary: false) { value language { id } }
      snippet(primary: false) { value language { id } }
      studyQuestions(primary: false) { value language { id } }
      bibleCitations {
        osisId
        bibleBook { name(primary: false) { value language { id } } }
        chapterStart
        verseStart
        chapterEnd
        verseEnd
      }
      images { videoStill }
      variants(input: { onlyPublished: true }) {
        language { id bcp47 name { value primary } }
      }
    }
  }
`

const VARIANT_QUERY = `
  query AgentsVariant($id: ID!, $languageId: ID!) {
    video(id: $id) {
      variants(input: { languageId: $languageId, onlyPublished: true }) {
        hls
        share
        lengthInMilliseconds
        downloadable
        downloads { quality size height width url }
      }
    }
  }
`

const MP4_QUALITIES = ['low', 'sd', 'high', 'fhd']

const cache = new Map<string, { expires: number; value: unknown }>()

async function gateway<T>(
  query: string,
  variables: Record<string, string>
): Promise<T> {
  const key = JSON.stringify([query.length, variables])
  const hit = cache.get(key)
  if (hit != null && hit.expires > Date.now()) return hit.value as T

  const response = await fetch(GATEWAY_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-graphql-client-name': 'arclight-agents'
    },
    body: JSON.stringify({ query, variables })
  })
  const body = (await response.json()) as {
    data?: T
    errors?: Array<{ message: string }>
  }
  if (body.errors != null && body.errors.length > 0) {
    if (body.errors.some((e) => /not found/i.test(e.message))) {
      return { video: null } as T
    }
    throw new AgentsError('upstream_error', 502, 'Upstream data error', {
      mediaId: variables.id
    })
  }
  if (body.data == null) {
    throw new AgentsError('upstream_error', 502, 'Upstream returned no data', {
      mediaId: variables.id
    })
  }
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value: body.data })
  return body.data
}

function pickName(names: LanguageName[], code: string): string {
  return names.find((n) => n.primary)?.value ?? names[0]?.value ?? code
}

function byLanguage(
  translations: Translation[],
  languageId: string
): Translation[] {
  return translations.filter((t) => t.language.id === languageId)
}

type Citation = NonNullable<CatalogResponse['video']>['bibleCitations'][number]

function formatReference(citation: Citation, book: string): string {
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

interface CatalogEntry {
  languageId: string
  code: string
  name: string
  missing: string[]
}

async function loadCatalog(mediaId: string): Promise<{
  video: NonNullable<CatalogResponse['video']>
  entries: CatalogEntry[]
}> {
  const data = await gateway<CatalogResponse>(CATALOG_QUERY, { id: mediaId })
  if (data.video == null) {
    throw new AgentsError(
      'media_not_found',
      404,
      `No media with id "${mediaId}"`,
      { mediaId }
    )
  }
  const video = data.video
  const seen = new Set<string>()
  const entries: CatalogEntry[] = []
  for (const variant of video.variants) {
    const { id, bcp47, name } = variant.language
    if (bcp47 == null || seen.has(id)) continue
    seen.add(id)
    const missing = REQUIRED_FIELDS.filter(
      (field) => byLanguage(video[field], id).length === 0
    )
    entries.push({
      languageId: id,
      code: bcp47.toLowerCase(),
      name: pickName(name, bcp47),
      missing
    })
  }
  return { video, entries }
}

export async function listLanguages(
  mediaId: string
): Promise<SupportedLanguage[]> {
  const { entries } = await loadCatalog(mediaId)
  const languages = new Map<string, SupportedLanguage>()
  for (const entry of entries) {
    if (entry.missing.length > 0 || languages.has(entry.code)) continue
    languages.set(entry.code, { code: entry.code, name: entry.name })
  }
  return [...languages.values()].sort((a, b) => a.code.localeCompare(b.code))
}

export async function getMedia(
  mediaId: string,
  languageCode: string
): Promise<Media> {
  const code = languageCode.trim().toLowerCase()
  const { video, entries } = await loadCatalog(mediaId)
  const supported = [
    ...new Set(entries.filter((e) => e.missing.length === 0).map((e) => e.code))
  ].sort()

  const matches = entries.filter((e) => e.code === code)
  if (matches.length === 0) {
    throw new AgentsError(
      'language_not_supported',
      404,
      `Media "${mediaId}" has no video in language "${code}". Use one of supportedLanguages.`,
      { mediaId, language: code, supportedLanguages: supported }
    )
  }

  const entry = matches.find((e) => e.missing.length === 0)
  if (entry == null) {
    throw new AgentsError(
      'translation_incomplete',
      422,
      `Media "${mediaId}" has video in "${code}" but its ${matches[0].missing.join(' and ')} ${matches[0].missing.length > 1 ? 'are' : 'is'} not translated. Use one of supportedLanguages.`,
      {
        mediaId,
        language: code,
        missing: matches[0].missing,
        supportedLanguages: supported
      }
    )
  }

  const variantData = await gateway<VariantResponse>(VARIANT_QUERY, {
    id: mediaId,
    languageId: entry.languageId
  })
  const variant = variantData.video?.variants[0]
  const snippet = byLanguage(video.snippet, entry.languageId)[0]?.value ?? null
  const studyQuestions = byLanguage(video.studyQuestions, entry.languageId).map(
    (q) => q.value
  )
  const bibleCitations = video.bibleCitations.map((citation) => {
    const book = byLanguage(citation.bibleBook.name, entry.languageId)[0]?.value
    return {
      book: book ?? citation.osisId,
      osisId: citation.osisId,
      reference: formatReference(citation, book ?? citation.osisId),
      translated: book != null
    }
  })
  const untranslated = [
    ...(snippet == null ? ['snippet'] : []),
    ...(studyQuestions.length === 0 ? ['studyQuestions'] : []),
    ...(bibleCitations.some((c) => !c.translated) ? ['bibleCitations'] : [])
  ]
  const mp4 =
    variant?.downloadable === true
      ? variant.downloads
          .filter((d) => MP4_QUALITIES.includes(d.quality))
          .sort((a, b) => a.height - b.height)
          .map((d) => ({
            quality: d.quality,
            width: d.width,
            height: d.height,
            sizeInBytes: d.size,
            url: d.url
          }))
      : []

  return {
    mediaId: video.id,
    language: { code: entry.code, name: entry.name },
    title: byLanguage(video.title, entry.languageId)[0].value,
    description: byLanguage(video.description, entry.languageId)[0].value,
    snippet,
    studyQuestions,
    bibleCitations: bibleCitations.map(({ book, osisId, reference }) => ({
      book,
      osisId,
      reference
    })),
    durationSeconds: Math.round((variant?.lengthInMilliseconds ?? 0) / 1000),
    imageUrl:
      video.images.find((i) => i.videoStill != null)?.videoStill ?? null,
    hls: variant?.hls ?? null,
    shareUrl: variant?.share?.replace(/^http:/, 'https:') ?? null,
    downloadable: variant?.downloadable ?? false,
    mp4,
    untranslated
  }
}

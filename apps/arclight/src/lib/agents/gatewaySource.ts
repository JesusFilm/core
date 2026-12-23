import { logger as parentLogger } from '../../logger'
import { generateCacheKey, getWithStaleCache } from '../cache'

import {
  AgentsSource,
  LanguageRef,
  ListingRecord,
  LocalizedText,
  MediaRecord,
  SourceError,
  VariantRecord
} from './source'
import { cleanText } from './text'

const GATEWAY_URL =
  process.env.AGENTS_GATEWAY_URL ?? 'https://api-gateway.central.jesusfilm.org/'

const GATEWAY_TIMEOUT_MS = 10_000
const SLOW_GATEWAY_MS = 1000

const logger = parentLogger.child({ module: 'agents' })

interface GatewayText {
  value: string
  language: { id: string }
}

interface GatewayLanguage {
  id: string
  bcp47: string | null
  name: Array<{ value: string; primary: boolean }>
}

const MEDIA_QUERY = `
  query AgentsMedia($id: ID!) {
    video(id: $id) {
      id
      label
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
        id
        hls
        share
        lengthInMilliseconds
        downloadable
        downloads { quality size height width url }
      }
    }
  }
`

const CHILDREN_QUERY = `
  query AgentsChildren($id: ID!) {
    video(id: $id) { children { id } }
  }
`

const LANGUAGES_QUERY = `
  query AgentsLanguages($code: [String!]) {
    languages(where: { bcp47: $code }, limit: 10) {
      id
      bcp47
      name { value primary }
    }
  }
`

const LISTING_QUERY = `
  query AgentsListing($ids: [ID!], $languageId: ID!) {
    videos(where: { ids: $ids }, limit: 500) {
      id
      label
      title(languageId: $languageId) { value }
      description(languageId: $languageId) { value }
      images { videoStill }
      variants(input: { languageId: $languageId, onlyPublished: true }) {
        id
        lengthInMilliseconds
      }
    }
  }
`

interface GatewayBody<T> {
  data?: T
  errors?: Array<{ message: string }>
}

async function post<T>(
  name: string,
  query: string,
  variables: Record<string, unknown>
): Promise<GatewayBody<T>> {
  let response: Response
  try {
    response = await fetch(GATEWAY_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-graphql-client-name': 'arclight'
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS)
    })
  } catch {
    throw new SourceError(`Gateway unreachable for ${name}`)
  }
  if (!response.ok) {
    throw new SourceError(`Gateway returned ${response.status} for ${name}`)
  }
  try {
    return (await response.json()) as GatewayBody<T>
  } catch {
    throw new SourceError(`Gateway returned invalid JSON for ${name}`)
  }
}

async function load<T>(
  name: string,
  query: string,
  variables: Record<string, unknown>,
  notFoundValue?: T
): Promise<{ value: T }> {
  const startedAt = performance.now()
  let body: GatewayBody<T>
  try {
    body = await post<T>(name, query, variables)
  } finally {
    const durationMs = Math.round(performance.now() - startedAt)
    if (durationMs > SLOW_GATEWAY_MS) {
      logger.warn({ query: name, durationMs }, 'Slow gateway request')
    }
  }
  if ((body.errors?.length ?? 0) > 0) {
    const notFound =
      body.errors?.some((e) => /not found/i.test(e.message)) ?? false
    if (notFound && notFoundValue !== undefined) return { value: notFoundValue }
    throw new SourceError(`Gateway error in ${name}`)
  }
  if (body.data == null) {
    throw new SourceError(`Gateway returned no data for ${name}`)
  }
  return { value: body.data }
}

async function request<T>(
  name: string,
  query: string,
  variables: Record<string, unknown>,
  notFoundValue?: T
): Promise<T> {
  let pending: Promise<{ value: T }> | undefined
  const { value } = await getWithStaleCache(
    generateCacheKey(['agents', name, JSON.stringify(variables)]),
    () => (pending ??= load(name, query, variables, notFoundValue))
  )
  return value
}

function localized(texts: GatewayText[]): LocalizedText[] {
  return texts.flatMap((t) => {
    const value = cleanText(t.value)
    return value === '' ? [] : [{ value, languageId: t.language.id }]
  })
}

function cleanTitle(value: string | undefined): string | null {
  if (value == null) return null
  const title = cleanText(value)
  return title === '' ? null : title
}

function toLanguageRef(language: GatewayLanguage): LanguageRef | null {
  if (language.bcp47 == null) return null
  const name =
    language.name.find((n) => n.primary)?.value ??
    language.name[0]?.value ??
    language.bcp47
  return { id: language.id, code: language.bcp47.toLowerCase(), name }
}

function firstStill(
  images: Array<{ videoStill: string | null }>
): string | null {
  return images.find((i) => i.videoStill != null)?.videoStill ?? null
}

export const gatewaySource: AgentsSource = {
  async getMedia(mediaId) {
    const data = await request<{
      video: {
        id: string
        label: string
        title: GatewayText[]
        description: GatewayText[]
        snippet: GatewayText[]
        studyQuestions: GatewayText[]
        bibleCitations: Array<{
          osisId: string
          bibleBook: { name: GatewayText[] }
          chapterStart: number
          verseStart: number | null
          chapterEnd: number | null
          verseEnd: number | null
        }>
        images: Array<{ videoStill: string | null }>
        variants: Array<{ language: GatewayLanguage }>
      } | null
    }>('media', MEDIA_QUERY, { id: mediaId }, { video: null })
    const video = data.video
    if (video == null) return null

    const seen = new Set<string>()
    const variantLanguages: LanguageRef[] = []
    for (const { language } of video.variants) {
      const ref = toLanguageRef(language)
      if (ref == null || seen.has(ref.id)) continue
      seen.add(ref.id)
      variantLanguages.push(ref)
    }

    const record: MediaRecord = {
      id: video.id,
      label: video.label,
      title: localized(video.title),
      description: localized(video.description),
      snippet: localized(video.snippet),
      studyQuestions: localized(video.studyQuestions),
      bibleCitations: video.bibleCitations.map((c) => ({
        osisId: c.osisId,
        bookNames: localized(c.bibleBook.name),
        chapterStart: c.chapterStart,
        verseStart: c.verseStart,
        chapterEnd: c.chapterEnd,
        verseEnd: c.verseEnd
      })),
      imageUrl: firstStill(video.images),
      variantLanguages
    }
    return record
  },

  async getVariant(mediaId, languageId) {
    const data = await request<{
      video: {
        variants: Array<{
          id: string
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
    }>('variant', VARIANT_QUERY, { id: mediaId, languageId }, { video: null })
    const variant = data.video?.variants[0]
    if (variant == null) return null
    const record: VariantRecord = {
      id: variant.id,
      hls: variant.hls,
      shareUrl: variant.share?.replace(/^http:/, 'https:') ?? null,
      durationMs: variant.lengthInMilliseconds,
      downloadable: variant.downloadable,
      downloads: variant.downloads.map((d) => ({
        quality: d.quality,
        width: d.width,
        height: d.height,
        sizeInBytes: d.size,
        url: d.url
      }))
    }
    return record
  },

  async getChildIds(mediaId) {
    const data = await request<{
      video: { children: Array<{ id: string }> } | null
    }>('children', CHILDREN_QUERY, { id: mediaId }, { video: null })
    return data.video?.children.map((c) => c.id) ?? []
  },

  async findLanguages(code) {
    const data = await request<{ languages: GatewayLanguage[] }>(
      'languages',
      LANGUAGES_QUERY,
      { code }
    )
    return data.languages
      .map(toLanguageRef)
      .filter((l): l is LanguageRef => l != null && l.code === code)
  },

  async listInLanguage(mediaIds, languageId) {
    const data = await request<{
      videos: Array<{
        id: string
        label: string
        title: Array<{ value: string }>
        description: Array<{ value: string }>
        images: Array<{ videoStill: string | null }>
        variants: Array<{ id: string; lengthInMilliseconds: number }>
      }>
    }>('listing', LISTING_QUERY, { ids: mediaIds, languageId })
    return data.videos.map(
      (v): ListingRecord => ({
        id: v.id,
        label: v.label,
        title: cleanTitle(v.title[0]?.value),
        hasDescription: v.description.some((d) => cleanText(d.value) !== ''),
        imageUrl: firstStill(v.images),
        variant:
          v.variants[0] != null
            ? {
                id: v.variants[0].id,
                durationMs: v.variants[0].lengthInMilliseconds
              }
            : null
      })
    )
  }
}

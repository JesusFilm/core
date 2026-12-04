export interface LanguageRef {
  id: string
  code: string
  name: string
}

export interface LocalizedText {
  value: string
  languageId: string
}

export interface BibleCitationRecord {
  osisId: string
  bookNames: LocalizedText[]
  chapterStart: number
  verseStart: number | null
  chapterEnd: number | null
  verseEnd: number | null
}

export interface MediaRecord {
  id: string
  label: string
  title: LocalizedText[]
  description: LocalizedText[]
  snippet: LocalizedText[]
  studyQuestions: LocalizedText[]
  bibleCitations: BibleCitationRecord[]
  imageUrl: string | null
  variantLanguages: LanguageRef[]
}

export interface DownloadRecord {
  quality: string
  width: number
  height: number
  sizeInBytes: number
  url: string
}

export interface VariantRecord {
  id: string
  hls: string | null
  shareUrl: string | null
  durationMs: number
  downloadable: boolean
  downloads: DownloadRecord[]
}

export interface ListingRecord {
  id: string
  label: string
  title: string | null
  hasDescription: boolean
  imageUrl: string | null
  variant: { id: string; durationMs: number } | null
}

export interface AgentsSource {
  getMedia(mediaId: string): Promise<MediaRecord | null>
  getVariant(mediaId: string, languageId: string): Promise<VariantRecord | null>
  getChildIds(mediaId: string): Promise<string[]>
  findLanguages(code: string): Promise<LanguageRef[]>
  listInLanguage(
    mediaIds: string[],
    languageId: string
  ): Promise<ListingRecord[]>
}

export class SourceError extends Error {}

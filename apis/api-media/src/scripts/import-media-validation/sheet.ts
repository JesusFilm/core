import { parse } from 'csv/sync'

export const MEDIA_VALIDATION_FIELDS = [
  'gospelPresentation',
  'gospelStartSeconds',
  'gospelEndSeconds',
  'opportunityToRespond',
  'opportunityToRespondEndSeconds',
  'biblicallyAccuratePortrayal',
  'personOfJesusDisplayed',
  'validationComments'
] as const

export type MediaValidationField = (typeof MEDIA_VALIDATION_FIELDS)[number]

export interface MediaValidationValues {
  gospelPresentation?: boolean
  gospelStartSeconds?: number
  gospelEndSeconds?: number
  opportunityToRespond?: boolean
  opportunityToRespondEndSeconds?: number
  biblicallyAccuratePortrayal?: boolean
  personOfJesusDisplayed?: boolean
  validationComments?: string
}

export const COLUMNS = {
  gospelPresentation: 'Gospel Presentation',
  gospelStart: 'Timestamp at START of Gospel Presentation',
  gospelEnd: 'Timestamp at END of Gospel Presentation',
  opportunityToRespond:
    'Cru Gospel Presentation INCLUDES Opportunity to Respond',
  opportunityToRespondEnd: 'Timestamp of END of Opportunity to Respond',
  cruGospel: 'Cru Gospel (previously identified)',
  biblicallyAccuratePortrayal: 'Biblically Accurate Portrayal of Jesus',
  personOfJesusDisplayed: 'Person of Jesus Displayed',
  videoId: 'MCID',
  comments: 'Comments'
} as const

type ColumnKey = keyof typeof COLUMNS

const VALIDATION_COLUMNS: ColumnKey[] = [
  'gospelPresentation',
  'gospelStart',
  'gospelEnd',
  'opportunityToRespond',
  'opportunityToRespondEnd',
  'cruGospel',
  'biblicallyAccuratePortrayal',
  'personOfJesusDisplayed',
  'comments'
]

export const CRU_GOSPEL_LABEL = 'Cru Gospel (previously identified)'

export interface MalformedValue {
  row: number
  videoId: string
  column: string
  value: string
}

export interface SheetVideo {
  videoId: string
  /** Spreadsheet row numbers (header is row 1) that carried data. */
  rows: number[]
  values: MediaValidationValues
}

export interface DuplicateConflict {
  videoId: string
  rows: number[]
  values: MediaValidationValues[]
}

export interface SheetParseResult {
  totalRows: number
  videos: SheetVideo[]
  rowsWithoutVideoId: number[]
  /** Video ids whose every row had no validation data. */
  videoIdsWithoutData: string[]
  duplicateConflicts: DuplicateConflict[]
  malformed: MalformedValue[]
}

const HMS_PATTERN = /^(\d{1,2}):(\d{2}):(\d{2})$/
const MS_PATTERN = /^(\d{1,2}):(\d{2})$/

/**
 * Mirrors videos-admin's `_VideoMediaValidation/parseTimestamp` (an app
 * module the API cannot import), so the sheet accepts exactly what Nexus
 * accepts. Empty input yields `null`; anything malformed yields `undefined`.
 */
export function parseTimestamp(value: string): number | null | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return null

  const hms = HMS_PATTERN.exec(trimmed)
  const ms = hms == null ? MS_PATTERN.exec(trimmed) : null
  if (hms == null && ms == null) return undefined

  const hours = hms == null ? 0 : Number(hms[1])
  const minutes = Number(hms?.[2] ?? ms?.[1])
  const seconds = Number(hms?.[3] ?? ms?.[2])
  if (minutes > 59 || seconds > 59) return undefined

  return hours * 3600 + minutes * 60 + seconds
}

export function formatTimestamp(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}

/** Y/N cell → boolean. Empty yields `null`; anything else `undefined`. */
export function parseYesNo(value: string): boolean | null | undefined {
  const normalized = value.trim().toUpperCase()
  if (normalized === '') return null
  if (normalized === 'Y' || normalized === 'YES') return true
  if (normalized === 'N' || normalized === 'NO') return false
  return undefined
}

// Sheet headers carry trailing spaces and in-cell line breaks.
function normalizeHeader(header: string): string {
  return header.replace(/\s+/g, ' ').trim()
}

function resolveColumnIndexes(header: string[]): Record<ColumnKey, number> {
  const normalized = header.map(normalizeHeader)
  const indexes = {} as Record<ColumnKey, number>
  const missing: string[] = []
  for (const [key, name] of Object.entries(COLUMNS) as [ColumnKey, string][]) {
    const index = normalized.indexOf(name)
    if (index === -1) missing.push(name)
    indexes[key] = index
  }
  if (missing.length > 0) {
    throw new Error(`CSV is missing expected column(s): ${missing.join(', ')}`)
  }
  return indexes
}

function parseRowValues(
  cell: (key: ColumnKey) => string,
  report: (key: ColumnKey) => void
): MediaValidationValues {
  const values: MediaValidationValues = {}

  const yesNo = (
    key: ColumnKey,
    field:
      | 'gospelPresentation'
      | 'opportunityToRespond'
      | 'biblicallyAccuratePortrayal'
      | 'personOfJesusDisplayed'
  ): void => {
    const parsed = parseYesNo(cell(key))
    if (parsed === undefined) return report(key)
    if (parsed !== null) values[field] = parsed
  }

  const timestamp = (
    key: ColumnKey,
    field:
      | 'gospelStartSeconds'
      | 'gospelEndSeconds'
      | 'opportunityToRespondEndSeconds'
  ): void => {
    const parsed = parseTimestamp(cell(key))
    if (parsed === undefined) return report(key)
    if (parsed !== null) values[field] = parsed
  }

  yesNo('gospelPresentation', 'gospelPresentation')
  timestamp('gospelStart', 'gospelStartSeconds')
  timestamp('gospelEnd', 'gospelEndSeconds')
  yesNo('opportunityToRespond', 'opportunityToRespond')
  timestamp('opportunityToRespondEnd', 'opportunityToRespondEndSeconds')
  yesNo('biblicallyAccuratePortrayal', 'biblicallyAccuratePortrayal')
  yesNo('personOfJesusDisplayed', 'personOfJesusDisplayed')

  // There is no Video field for "Cru Gospel (previously identified)", so it
  // is kept as its own line in the comments rather than dropped.
  const commentLines: string[] = []
  const sheetComment = cell('comments')
  if (sheetComment !== '') commentLines.push(sheetComment)
  const cruGospel = parseYesNo(cell('cruGospel'))
  if (cruGospel === undefined) report('cruGospel')
  else if (cruGospel !== null)
    commentLines.push(`${CRU_GOSPEL_LABEL}: ${cruGospel ? 'Yes' : 'No'}`)
  if (commentLines.length > 0)
    values.validationComments = commentLines.join('\n')

  return values
}

function sameValues(
  a: MediaValidationValues,
  b: MediaValidationValues
): boolean {
  return MEDIA_VALIDATION_FIELDS.every((field) => a[field] === b[field])
}

/**
 * Parses the "Global Media Validation and Data Entry" sheet export into one
 * entry per video. Rows without an MCID or without any validation data are
 * dropped; a video whose rows disagree is reported and left out entirely.
 */
export function parseMediaValidationSheet(csv: string): SheetParseResult {
  const records: string[][] = parse(csv, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true
  })
  if (records.length === 0) throw new Error('CSV is empty')

  const [header, ...rows] = records
  const indexes = resolveColumnIndexes(header)

  const rowsWithoutVideoId: number[] = []
  const malformed: MalformedValue[] = []
  const rowsByVideoId = new Map<
    string,
    { row: number; values: MediaValidationValues; hasData: boolean }[]
  >()

  rows.forEach((record, index) => {
    const row = index + 2
    const cell = (key: ColumnKey): string => (record[indexes[key]] ?? '').trim()
    const videoId = cell('videoId')
    if (videoId === '') {
      rowsWithoutVideoId.push(row)
      return
    }
    const hasData = VALIDATION_COLUMNS.some((key) => cell(key) !== '')
    const values = parseRowValues(cell, (key) =>
      malformed.push({ row, videoId, column: COLUMNS[key], value: cell(key) })
    )
    const entries = rowsByVideoId.get(videoId) ?? []
    entries.push({ row, values, hasData })
    rowsByVideoId.set(videoId, entries)
  })

  const videos: SheetVideo[] = []
  const videoIdsWithoutData: string[] = []
  const duplicateConflicts: DuplicateConflict[] = []

  for (const [videoId, entries] of rowsByVideoId) {
    const withData = entries.filter((entry) => entry.hasData)
    if (withData.length === 0) {
      videoIdsWithoutData.push(videoId)
      continue
    }
    const [first, ...rest] = withData
    if (rest.some((entry) => !sameValues(first.values, entry.values))) {
      duplicateConflicts.push({
        videoId,
        rows: withData.map((entry) => entry.row),
        values: withData.map((entry) => entry.values)
      })
      continue
    }
    videos.push({
      videoId,
      rows: withData.map((entry) => entry.row),
      values: first.values
    })
  }

  return {
    totalRows: rows.length,
    videos,
    rowsWithoutVideoId,
    videoIdsWithoutData,
    duplicateConflicts,
    malformed
  }
}

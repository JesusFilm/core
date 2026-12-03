import {
  CRU_GOSPEL_LABEL,
  MEDIA_VALIDATION_FIELDS,
  type MediaValidationField,
  type MediaValidationValues,
  type SheetParseResult,
  type SheetVideo
} from './sheet'

export type CurrentMediaValidation = { id: string } & {
  [Field in MediaValidationField]: boolean | number | string | null
}

export interface FieldConflict {
  field: MediaValidationField
  current: boolean | number | string
  sheet: boolean | number | string
}

export interface VideoImportPlan {
  videoId: string
  rows: number[]
  /** Fields that are NULL in the DB and will be filled from the sheet. */
  fills: MediaValidationValues
  /** Fields already set in the DB to something other than the sheet value. */
  conflicts: FieldConflict[]
  /**
   * Set when filling would leave the gospel start after the gospel end,
   * which videoUpdate rejects; neither timestamp is filled then.
   */
  invalidGospelRange?: { startSeconds: number; endSeconds: number }
}

export interface ImportPlan {
  videos: VideoImportPlan[]
  unknownVideos: SheetVideo[]
}

function setValue(
  values: MediaValidationValues,
  field: MediaValidationField,
  value: MediaValidationValues[MediaValidationField]
): void {
  ;(values as Record<MediaValidationField, unknown>)[field] = value
}

/**
 * Fill-only: a field is written only while it is NULL in the DB, so nothing
 * entered in Nexus is ever overwritten, and a rerun after --apply finds every
 * field already matching and plans no writes.
 */
export function planImport(
  sheetVideos: SheetVideo[],
  currentById: Map<string, CurrentMediaValidation>
): ImportPlan {
  const videos: VideoImportPlan[] = []
  const unknownVideos: SheetVideo[] = []

  for (const sheetVideo of sheetVideos) {
    const current = currentById.get(sheetVideo.videoId)
    if (current == null) {
      unknownVideos.push(sheetVideo)
      continue
    }

    const fills: MediaValidationValues = {}
    const conflicts: FieldConflict[] = []
    for (const field of MEDIA_VALIDATION_FIELDS) {
      const sheetValue = sheetVideo.values[field]
      if (sheetValue === undefined) continue
      const currentValue = current[field]
      if (currentValue == null) {
        setValue(fills, field, sheetValue)
      } else if (currentValue !== sheetValue) {
        conflicts.push({ field, current: currentValue, sheet: sheetValue })
      }
    }

    const plan: VideoImportPlan = {
      videoId: sheetVideo.videoId,
      rows: sheetVideo.rows,
      fills,
      conflicts
    }

    const start = fills.gospelStartSeconds ?? current.gospelStartSeconds
    const end = fills.gospelEndSeconds ?? current.gospelEndSeconds
    if (
      (fills.gospelStartSeconds !== undefined ||
        fills.gospelEndSeconds !== undefined) &&
      typeof start === 'number' &&
      typeof end === 'number' &&
      start > end
    ) {
      delete fills.gospelStartSeconds
      delete fills.gospelEndSeconds
      plan.invalidGospelRange = { startSeconds: start, endSeconds: end }
    }

    videos.push(plan)
  }

  return { videos, unknownVideos }
}

export function hasFills(plan: VideoImportPlan): boolean {
  return Object.keys(plan.fills).length > 0
}

interface FieldCount {
  total: number
  yes?: number
  no?: number
}

export interface ImportSummary {
  csvRows: number
  rowsWithoutVideoId: number
  uniqueVideoIds: number
  videoIdsWithoutData: number
  sheetVideosWithData: number
  duplicateConflicts: string[]
  unknownVideoIds: string[]
  malformedValues: number
  videosToUpdate: number
  fieldsToFill: Partial<Record<MediaValidationField, FieldCount>>
  commentsToFill: { withSheetComment: number; withCruGospelLine: number }
  videosWithConflicts: number
  fieldConflicts: number
  invalidGospelRanges: string[]
  videosAlreadyUpToDate: number
}

export function summarizeImport(
  sheet: SheetParseResult,
  plan: ImportPlan
): ImportSummary {
  const fieldsToFill: Partial<Record<MediaValidationField, FieldCount>> = {}
  const commentsToFill = { withSheetComment: 0, withCruGospelLine: 0 }

  for (const video of plan.videos) {
    for (const [field, value] of Object.entries(video.fills) as [
      MediaValidationField,
      MediaValidationValues[MediaValidationField]
    ][]) {
      const count = fieldsToFill[field] ?? { total: 0 }
      count.total += 1
      if (typeof value === 'boolean') {
        if (value) count.yes = (count.yes ?? 0) + 1
        else count.no = (count.no ?? 0) + 1
      }
      fieldsToFill[field] = count
    }
    const comments = video.fills.validationComments
    if (comments != null) {
      const lines = comments.split('\n')
      if (!lines[0].startsWith(`${CRU_GOSPEL_LABEL}:`))
        commentsToFill.withSheetComment += 1
      if (lines.some((line) => line.startsWith(`${CRU_GOSPEL_LABEL}:`)))
        commentsToFill.withCruGospelLine += 1
    }
  }

  const uniqueVideoIds =
    sheet.videos.length +
    sheet.videoIdsWithoutData.length +
    sheet.duplicateConflicts.length

  return {
    csvRows: sheet.totalRows,
    rowsWithoutVideoId: sheet.rowsWithoutVideoId.length,
    uniqueVideoIds,
    videoIdsWithoutData: sheet.videoIdsWithoutData.length,
    sheetVideosWithData: sheet.videos.length,
    duplicateConflicts: sheet.duplicateConflicts.map((d) => d.videoId),
    unknownVideoIds: plan.unknownVideos.map((video) => video.videoId),
    malformedValues: sheet.malformed.length,
    videosToUpdate: plan.videos.filter(hasFills).length,
    fieldsToFill,
    commentsToFill,
    videosWithConflicts: plan.videos.filter((v) => v.conflicts.length > 0)
      .length,
    fieldConflicts: plan.videos.reduce((n, v) => n + v.conflicts.length, 0),
    invalidGospelRanges: plan.videos
      .filter((v) => v.invalidGospelRange != null)
      .map((v) => v.videoId),
    videosAlreadyUpToDate: plan.videos.filter(
      (v) =>
        !hasFills(v) && v.conflicts.length === 0 && v.invalidGospelRange == null
    ).length
  }
}

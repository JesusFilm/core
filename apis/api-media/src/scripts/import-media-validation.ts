import { mkdir, readFile, writeFile } from 'fs/promises'
import path from 'path'

import { type Prisma, prisma } from '@core/prisma/media/client'

import { logger } from '../logger'

import { hasFlag } from './cliFlags'
import {
  type CurrentMediaValidation,
  type ImportPlan,
  type ImportSummary,
  type VideoImportPlan,
  hasFills,
  planImport,
  summarizeImport
} from './import-media-validation/plan'
import {
  MEDIA_VALIDATION_FIELDS,
  type MediaValidationField,
  type SheetParseResult,
  formatTimestamp,
  parseMediaValidationSheet
} from './import-media-validation/sheet'

const DEFAULT_DIFF_PATH = path.resolve(
  '.cache/api-media/media-validation-import-diff.json'
)
const BATCH_SIZE = 50

const MEDIA_VALIDATION_SELECT = {
  id: true,
  gospelPresentation: true,
  gospelStartSeconds: true,
  gospelEndSeconds: true,
  opportunityToRespond: true,
  opportunityToRespondEndSeconds: true,
  biblicallyAccuratePortrayal: true,
  personOfJesusDisplayed: true,
  validationComments: true
} satisfies Prisma.VideoSelect

const SECONDS_FIELDS = new Set<MediaValidationField>([
  'gospelStartSeconds',
  'gospelEndSeconds',
  'opportunityToRespondEndSeconds'
])

export interface ApplyResult {
  updatedVideoIds: string[]
  /** Planned videos whose fields were filled by someone else mid-run. */
  changedSinceReadVideoIds: string[]
}

/** A batch failed; `partialResult` holds the batches already committed. */
export class ApplyImportPlanError extends Error {
  constructor(
    readonly partialResult: ApplyResult,
    cause: unknown
  ) {
    super(
      `Media Validation apply failed after ${partialResult.updatedVideoIds.length} updates`,
      { cause }
    )
    this.name = 'ApplyImportPlanError'
  }
}

/**
 * Each update repeats `field: null` for every field it writes, so a value
 * entered in Nexus between the dry read and this write is never overwritten:
 * the update matches no row and is reported instead.
 */
export async function applyImportPlan(
  plans: VideoImportPlan[],
  batchSize = BATCH_SIZE
): Promise<ApplyResult> {
  const result: ApplyResult = {
    updatedVideoIds: [],
    changedSinceReadVideoIds: []
  }
  const writable = plans.filter(hasFills)

  for (let start = 0; start < writable.length; start += batchSize) {
    const batch = writable.slice(start, start + batchSize)
    let counts: Prisma.BatchPayload[]
    try {
      counts = await prisma.$transaction(
        batch.map((plan) =>
          prisma.video.updateMany({
            where: {
              id: plan.videoId,
              ...Object.fromEntries(
                Object.keys(plan.fills).map((field) => [field, null])
              )
            },
            data: plan.fills
          })
        )
      )
    } catch (error) {
      throw new ApplyImportPlanError(result, error)
    }
    batch.forEach((plan, index) => {
      if (counts[index].count > 0) result.updatedVideoIds.push(plan.videoId)
      else result.changedSinceReadVideoIds.push(plan.videoId)
    })
    logger.info(
      { done: Math.min(start + batchSize, writable.length) },
      `Applied ${Math.min(start + batchSize, writable.length)}/${writable.length}`
    )
  }

  return result
}

function display(
  field: MediaValidationField,
  value: boolean | number | string | null | undefined
): unknown {
  if (typeof value === 'number' && SECONDS_FIELDS.has(field))
    return `${formatTimestamp(value)} (${value}s)`
  return value
}

function buildDiff(
  csvPath: string,
  mode: 'dry-run' | 'apply',
  sheet: SheetParseResult,
  plan: ImportPlan,
  summary: ImportSummary,
  applyResult?: ApplyResult,
  applyError?: string
): unknown {
  return {
    generatedAt: new Date().toISOString(),
    csvPath,
    mode,
    summary,
    applyResult,
    applyError,
    videos: plan.videos
      .filter(
        (video) =>
          hasFills(video) ||
          video.conflicts.length > 0 ||
          video.invalidGospelRange != null
      )
      .map((video) => ({
        videoId: video.videoId,
        rows: video.rows,
        fill: Object.fromEntries(
          MEDIA_VALIDATION_FIELDS.filter(
            (field) => video.fills[field] !== undefined
          ).map((field) => [
            field,
            { from: null, to: display(field, video.fills[field]) }
          ])
        ),
        conflicts: video.conflicts.map((conflict) => ({
          field: conflict.field,
          db: display(conflict.field, conflict.current),
          sheet: display(conflict.field, conflict.sheet)
        })),
        invalidGospelRange: video.invalidGospelRange
      })),
    unknownVideos: plan.unknownVideos.map(({ videoId, rows }) => ({
      videoId,
      rows
    })),
    duplicateConflicts: sheet.duplicateConflicts,
    malformed: sheet.malformed,
    rowsWithoutVideoId: sheet.rowsWithoutVideoId
  }
}

function describeDatabase(): string {
  const url = process.env.PG_DATABASE_URL_MEDIA
  if (url == null || url === '') return '(PG_DATABASE_URL_MEDIA unset)'
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname}`
  } catch {
    return '(unparseable PG_DATABASE_URL_MEDIA)'
  }
}

export async function importMediaValidation(
  csvPath: string,
  apply: boolean,
  diffPath = DEFAULT_DIFF_PATH
): Promise<{ summary: ImportSummary; applyResult?: ApplyResult }> {
  logger.info(
    {
      csvPath,
      database: describeDatabase(),
      mode: apply ? 'apply' : 'dry-run'
    },
    'Media Validation import starting'
  )

  const sheet = parseMediaValidationSheet(await readFile(csvPath, 'utf8'))
  const currentVideos: CurrentMediaValidation[] = await prisma.video.findMany({
    where: { id: { in: sheet.videos.map((video) => video.videoId) } },
    select: MEDIA_VALIDATION_SELECT
  })
  const plan = planImport(
    sheet.videos,
    new Map(currentVideos.map((video) => [video.id, video]))
  )
  const summary = summarizeImport(sheet, plan)

  const mode = apply ? 'apply' : 'dry-run'
  async function writeDiff(
    applyResult?: ApplyResult,
    applyError?: string
  ): Promise<void> {
    await mkdir(path.dirname(diffPath), { recursive: true })
    await writeFile(
      diffPath,
      `${JSON.stringify(
        buildDiff(csvPath, mode, sheet, plan, summary, applyResult, applyError),
        null,
        2
      )}\n`
    )
  }

  // Written before applying, so the plan survives a run that dies mid-apply.
  await writeDiff()

  let applyResult: ApplyResult | undefined
  if (apply) {
    try {
      applyResult = await applyImportPlan(plan.videos)
    } catch (error) {
      if (error instanceof ApplyImportPlanError)
        await writeDiff(error.partialResult, String(error.cause))
      throw error
    }
    await writeDiff(applyResult)
  }

  logger.info({ summary }, 'Media Validation import summary')
  if (applyResult != null) {
    logger.info(
      {
        updated: applyResult.updatedVideoIds.length,
        changedSinceRead: applyResult.changedSinceReadVideoIds
      },
      'Media Validation import applied'
    )
  } else {
    logger.info('Dry run only: pass --apply to write')
  }
  logger.info({ diffPath }, 'Per-video diff written')

  return { summary, applyResult }
}

export async function main(argv: string[] = process.argv): Promise<void> {
  const csvPath = argv.slice(2).find((arg) => !arg.startsWith('--'))
  if (csvPath == null) {
    logger.error('Usage: import-media-validation <path/to/sheet.csv> [--apply]')
    process.exitCode = 1
    return
  }

  try {
    await importMediaValidation(path.resolve(csvPath), hasFlag(argv, 'apply'))
  } catch (error) {
    logger.error({ error }, 'Media Validation import failed')
    process.exitCode = 1
  } finally {
    await prisma.$disconnect()
  }
}

if (require.main === module) {
  void main()
}

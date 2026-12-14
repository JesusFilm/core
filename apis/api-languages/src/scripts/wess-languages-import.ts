import { prisma } from '@core/prisma/languages/client'

import {
  ENGLISH_LANGUAGE_ID,
  demoteNonEnglishPrimaryNames
} from '../lib/primaryLanguageName'

import { withWessImportLock } from './wess-import-lock'
import {
  createWessImportLogger,
  fetchWessWithTimeout,
  parseWessResponseBody,
  readRequiredEnv
} from './wess-import-utils'
import {
  type WessLanguageRow,
  extractWessRowArray,
  normalizeLanguageSlugBase,
  normalizeWessLanguageRow
} from './wess-language-parsers'

export {
  extractWessRowArray,
  normalizeLanguageSlugBase,
  normalizeWessLanguageRow
} from './wess-language-parsers'

/**
 * WESS QueryRunner settings (edit here). The API token must stay in env (`WESS_API_TOKEN`).
 */
const WESS_API_BASE_URL = 'https://www.mydigitalwork.space'
const WESS_LANGUAGES_QUERY_ID = '154'
const WESS_ENDPOINT_PATH = '/QueryRunner/rest/QueryAPI/GetData'

/** Log upsert progress every N rows (plus first and last). */
const WESS_IMPORT_PROGRESS_LOG_EVERY = 2500

const log = createWessImportLogger('languages')

async function fetchWessLanguages(): Promise<WessLanguageRow[]> {
  const token = readRequiredEnv('WESS_API_TOKEN')
  const url = new URL(WESS_ENDPOINT_PATH, WESS_API_BASE_URL)
  url.searchParams.set('QueryId', WESS_LANGUAGES_QUERY_ID)

  log.info(
    `Step 1/4: requesting WESS GetData (${url.origin}${url.pathname}?QueryId=…)`
  )

  const response = await fetchWessWithTimeout(url.toString(), {
    method: 'GET',
    headers: {
      token
    }
  })

  log.info(
    `Step 2/4: HTTP ${response.status} ${response.statusText} — reading response body…`
  )

  const bodyText = await response
    .text()
    .catch(() => 'No response body available')

  if (!response.ok) {
    throw new Error(
      `WESS request failed: ${response.status} ${response.statusText} - ${bodyText}`
    )
  }

  log.info(
    `Step 3/4: body received (${bodyText.length.toLocaleString()} chars), parsing JSON and rows…`
  )

  const payload = parseWessResponseBody(bodyText)
  const rawRows = extractWessRowArray(payload)
  const normalized = rawRows
    .map(normalizeWessLanguageRow)
    .filter((row): row is WessLanguageRow => row != null)

  log.info(
    `Step 4/4: normalized ${normalized.length.toLocaleString()} language row(s) from ${rawRows.length.toLocaleString()} raw row(s)`
  )

  return normalized
}

function pickSlugSourceText(row: WessLanguageRow): string {
  if (row.slug != null && row.slug.trim() !== '') {
    return row.slug.trim()
  }
  if (row.name != null && row.name.trim() !== '') {
    return row.name.trim()
  }
  return row.id
}

/** Resolves a unique `slug` for `owningLanguageId` (excludes that id from collision checks). */
async function resolveUniqueSlug(
  row: WessLanguageRow,
  owningLanguageId: string
): Promise<string> {
  const baseRaw = pickSlugSourceText(row)
  let base = normalizeLanguageSlugBase(baseRaw)
  if (base === '') {
    base = normalizeLanguageSlugBase(owningLanguageId)
  }
  if (base === '') {
    base = 'language'
  }

  let candidate = base
  let suffix = 2
  const maxAttempts = 100_000

  for (let i = 0; i < maxAttempts; i++) {
    const taken = await prisma.language.findFirst({
      where: {
        slug: candidate,
        id: { not: owningLanguageId }
      },
      select: { id: true }
    })
    if (taken == null) {
      return candidate
    }
    candidate = `${base}-${suffix}`
    suffix += 1
  }

  throw new Error(
    `Could not allocate a unique slug for language id ${owningLanguageId} after ${maxAttempts} attempts (base: ${base})`
  )
}

async function upsertLanguageNameEntry(params: {
  parentLanguageId: string
  languageId: string
  value: string
  primary: boolean
  /** Leave an existing row's `primary` untouched on update. */
  keepPrimaryOnUpdate?: boolean
}): Promise<void> {
  const { parentLanguageId, languageId, value, primary, keepPrimaryOnUpdate } =
    params
  await prisma.languageName.upsert({
    where: {
      parentLanguageId_languageId: {
        parentLanguageId,
        languageId
      }
    },
    create: {
      parentLanguageId,
      languageId,
      value,
      primary
    },
    update: keepPrimaryOnUpdate ? { value } : { value, primary }
  })
}

async function upsertLanguage(row: WessLanguageRow): Promise<void> {
  const existing = await prisma.language.findUnique({
    where: { id: row.id },
    select: { id: true, slug: true }
  })

  const slugMissing =
    existing == null || existing.slug == null || existing.slug.trim() === ''

  const computedSlug = slugMissing
    ? await resolveUniqueSlug(row, row.id)
    : undefined

  const hasVideosForCreate = row.hasVideos ?? false

  await prisma.language.upsert({
    where: { id: row.id },
    create: {
      id: row.id,
      ...(row.bcp47 != null ? { bcp47: row.bcp47 } : {}),
      ...(row.iso3 != null ? { iso3: row.iso3 } : {}),
      ...(computedSlug != null ? { slug: computedSlug } : {}),
      hasVideos: hasVideosForCreate
    },
    update: {
      ...(row.bcp47 != null ? { bcp47: row.bcp47 } : {}),
      ...(row.iso3 != null ? { iso3: row.iso3 } : {}),
      // WESS may promote a language to hasVideos but never demote it: api-media
      // sets the flag when a Variant is saved, and WESS does not know about
      // those, so a WESS `false` would hide languages that have published videos.
      ...(row.hasVideos === true ? { hasVideos: true } : {}),
      ...(computedSlug != null && existing != null
        ? { slug: computedSlug }
        : {})
    }
  })

  if (row.id === ENGLISH_LANGUAGE_ID) {
    return
  }

  // WESS only gives one label per row; store it as the English `LanguageName` (GraphQL default uses `languageId` 529).
  if (row.name != null) {
    await upsertLanguageNameEntry({
      parentLanguageId: row.id,
      languageId: ENGLISH_LANGUAGE_ID,
      value: row.name,
      primary: true
    })
    // Guard: the English name is the only primary; never leave a second one.
    await demoteNonEnglishPrimaryNames(row.id)
  }

  // The autonym is never primary: English stays the sole primary name.
  if (row.nativeName != null) {
    await upsertLanguageNameEntry({
      parentLanguageId: row.id,
      languageId: row.id,
      value: row.nativeName,
      primary: false,
      keepPrimaryOnUpdate: true
    })
  }
}

/**
 * Runs the WESS languages import and returns the number of rows upserted.
 * Safe to call in-process (e.g. from a GraphQL resolver): it never calls
 * `process.exit` and throws on failure so the caller can handle the error.
 */
export async function runWessLanguagesImport(): Promise<number> {
  log.info('Starting (this can take a while over HTTP and per-row DB upserts)…')
  const rows = await fetchWessLanguages()

  const total = rows.length
  log.info(
    `Database: upserting ${total.toLocaleString()} language(s) (progress every ${WESS_IMPORT_PROGRESS_LOG_EVERY.toLocaleString()} rows)…`
  )

  for (let i = 0; i < total; i++) {
    const n = i + 1
    if (n === 1 || n === total || n % WESS_IMPORT_PROGRESS_LOG_EVERY === 0) {
      log.info(`Upsert ${n.toLocaleString()}/${total.toLocaleString()}…`)
    }
    await upsertLanguage(rows[i])
  }

  if (rows.length > 0) {
    log.info('Updating ImportTimes (wessLanguageImport)…')
    await prisma.importTimes.upsert({
      where: { modelName: 'wessLanguageImport' },
      update: { lastImport: new Date() },
      create: { modelName: 'wessLanguageImport', lastImport: new Date() }
    })
  }

  log.info(`Finished successfully (${total.toLocaleString()} row(s)).`)
  return total
}

async function main(): Promise<void> {
  try {
    await withWessImportLock(runWessLanguagesImport)
    process.exit(0)
  } catch (error) {
    log.error({ err: error }, 'WESS languages import failed')
    process.exit(1)
  }
}

if (require.main === module) {
  main().catch((error) => {
    log.error({ err: error }, 'WESS languages import failed')
    process.exit(1)
  })
}

export default main

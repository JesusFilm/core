import { prisma } from '@core/prisma/languages/client'

/** The English `Language` id. A language's English name is its Primary Name. */
export const ENGLISH_LANGUAGE_ID = '529'

export interface LanguageNameRow {
  id: string
  parentLanguageId: string
  languageId: string
  primary: boolean
}

export interface PrimaryNamePlan {
  /** Name rows to set `primary: false` (autonyms and other non-English names). */
  demoteIds: string[]
  /** English name rows to set `primary: true`. */
  promoteIds: string[]
  /** Languages with 2+ primaries but no English name, left for a human. */
  unresolvedParentIds: string[]
}

/**
 * Plans the writes that leave exactly one primary name per language: the
 * English one. A language with no English name row is never changed.
 */
export function planPrimaryNameFixes(
  names: LanguageNameRow[]
): PrimaryNamePlan {
  const byParent = new Map<string, LanguageNameRow[]>()
  for (const name of names) {
    byParent.set(name.parentLanguageId, [
      ...(byParent.get(name.parentLanguageId) ?? []),
      name
    ])
  }

  const plan: PrimaryNamePlan = {
    demoteIds: [],
    promoteIds: [],
    unresolvedParentIds: []
  }
  for (const [parentLanguageId, rows] of byParent) {
    const english = rows.find(
      ({ languageId }) => languageId === ENGLISH_LANGUAGE_ID
    )
    if (english == null) {
      if (rows.filter(({ primary }) => primary).length > 1)
        plan.unresolvedParentIds.push(parentLanguageId)
      continue
    }
    if (!english.primary) plan.promoteIds.push(english.id)
    for (const row of rows) {
      if (row !== english && row.primary) plan.demoteIds.push(row.id)
    }
  }
  return plan
}

/**
 * Import guard: after an English name is written for a language, demote every
 * other name so no sync can leave two primaries.
 */
export async function demoteNonEnglishPrimaryNames(
  parentLanguageId: string
): Promise<void> {
  await prisma.languageName.updateMany({
    where: {
      parentLanguageId,
      languageId: { not: ENGLISH_LANGUAGE_ID },
      primary: true
    },
    data: { primary: false }
  })
}

import { Prisma, prisma } from '@core/prisma/languages/client'

/** The English `Language` id. A language's English name is its Primary Name. */
export const ENGLISH_LANGUAGE_ID = '529'

/**
 * Import guard: after an English name is written for a language, demote every
 * other name so no sync can leave two primaries.
 */
export async function demoteNonEnglishPrimaryNames(
  parentLanguageId: string,
  client: Prisma.TransactionClient = prisma
): Promise<void> {
  await client.languageName.updateMany({
    where: {
      parentLanguageId,
      languageId: { not: ENGLISH_LANGUAGE_ID },
      primary: true
    },
    data: { primary: false }
  })
}

import { prisma } from '@core/prisma/languages/client'

import { logger as baseLogger } from '../logger'
import { planPrimaryNameFixes } from '../lib/primaryLanguageName'

const log = baseLogger.child({ module: 'fix-language-primary-names' })

/**
 * Leaves exactly one primary `LanguageName` per language: the English one.
 * Dry-run by default (prints counts, writes nothing); pass `--apply` to write.
 */
async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const names = await prisma.languageName.findMany({
    select: {
      id: true,
      parentLanguageId: true,
      languageId: true,
      primary: true
    }
  })
  const plan = planPrimaryNameFixes(names)

  log.info(
    `${apply ? 'APPLY' : 'DRY RUN'}: demote ${plan.demoteIds.length} name(s), ` +
      `promote ${plan.promoteIds.length} English name(s), ` +
      `${plan.unresolvedParentIds.length} language(s) with 2+ primaries and no English name left untouched`
  )
  if (plan.unresolvedParentIds.length > 0)
    log.info(
      `Unresolved language ids: ${plan.unresolvedParentIds.join(', ')}`
    )
  if (!apply) return

  // Condition each write on the state the plan was built from, so a row
  // changed by a concurrent WESS import or admin mutation between the read
  // above and this transaction is left alone instead of clobbered.
  await prisma.$transaction([
    prisma.languageName.updateMany({
      where: { id: { in: plan.demoteIds }, primary: true },
      data: { primary: false }
    }),
    prisma.languageName.updateMany({
      where: { id: { in: plan.promoteIds }, primary: false },
      data: { primary: true }
    })
  ])
  log.info('Done.')
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log.error({ err: error }, 'fix-language-primary-names failed')
    process.exit(1)
  })

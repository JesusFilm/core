import { prisma } from '@core/prisma/languages/client'

import {
  applyPrimaryNameFixes,
  planPrimaryNameFixes
} from '../lib/primaryLanguageName'
import { logger as baseLogger } from '../logger'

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
    log.info(`Unresolved language ids: ${plan.unresolvedParentIds.join(', ')}`)
  if (!apply) return

  const { demoted, promoted } = await applyPrimaryNameFixes(plan)
  log.info(`Done: demoted ${demoted}, promoted ${promoted}.`)
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log.error({ err: error }, 'fix-language-primary-names failed')
    process.exit(1)
  })

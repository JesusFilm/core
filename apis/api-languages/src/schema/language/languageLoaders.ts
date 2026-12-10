import { createContextCache } from '@pothos/core'
import DataLoader from 'dataloader'

import {
  Language,
  LanguageName,
  Prisma,
  prisma
} from '@core/prisma/languages/client'

// Per-request batching for the two lookups that fan out when a query asks for
// many languages at once.
//
// Language.name used to be a Pothos relation. Pothos can fold one relation
// selection into the parent's Prisma query, but not a second alias with other
// arguments (name / fallbackName / nameNative), and not entities that came in
// through _entities. Those fell back to one Language.findUniqueOrThrow per
// language: ~2,000 Prisma operations for a GetJourney with a widely
// translated video, and 1,500+ for an Arclight media-languages page, each
// holding the event loop for seconds.
//
// With these loaders, every name selection with the same arguments in a tick
// becomes one languageName.findMany, and every Language entity becomes part of
// one language.findMany.

export interface LanguageNameArgs {
  languageId?: string | null
  primary?: boolean | null
}

/**
 * Which of a language's names to return. With no arguments: its English name
 * and its primary (native) name.
 */
export function languageNameWhere({
  languageId,
  primary
}: LanguageNameArgs): Prisma.LanguageNameWhereInput {
  const or: Prisma.LanguageNameWhereInput[] =
    languageId == null && primary == null
      ? [{ languageId: '529' }, { primary: true }]
      : []
  if (languageId != null) or.push({ languageId })
  if (primary != null) or.push({ primary })
  return { OR: or }
}

const languageNameLoaders = createContextCache(
  () => new Map<string, DataLoader<string, LanguageName[]>>()
)

function createLanguageNameLoader(
  args: LanguageNameArgs
): DataLoader<string, LanguageName[]> {
  return new DataLoader(async (parentLanguageIds) => {
    const names = await prisma.languageName.findMany({
      where: {
        AND: [
          { parentLanguageId: { in: [...parentLanguageIds] } },
          languageNameWhere(args)
        ]
      },
      orderBy: { primary: 'desc' }
    })
    const namesByLanguage = new Map<string, LanguageName[]>()
    for (const name of names) {
      const languageNames = namesByLanguage.get(name.parentLanguageId) ?? []
      languageNames.push(name)
      namesByLanguage.set(name.parentLanguageId, languageNames)
    }
    return parentLanguageIds.map((id) => namesByLanguage.get(id) ?? [])
  })
}

/** A language's names for these arguments, batched per request. */
export async function loadLanguageNames(
  context: object,
  parentLanguageId: string,
  args: LanguageNameArgs
): Promise<LanguageName[]> {
  const loaders = languageNameLoaders(context)
  const key = JSON.stringify([args.languageId ?? null, args.primary ?? null])
  let loader = loaders.get(key)
  if (loader == null) {
    loader = createLanguageNameLoader(args)
    loaders.set(key, loader)
  }
  return await loader.load(parentLanguageId)
}

/**
 * Forget a language's cached names, for every argument combination. Call
 * after writing its names, so a later selection in the same request (such as
 * a second aliased mutation) reads the new values instead of the cached ones.
 */
export function clearLanguageNames(
  context: object,
  parentLanguageId: string
): void {
  for (const loader of languageNameLoaders(context).values())
    loader.clear(parentLanguageId)
}

const languageLoaders = createContextCache(
  () =>
    new DataLoader<string, Language | null>(async (ids) => {
      const languages = await prisma.language.findMany({
        where: { id: { in: [...ids] } }
      })
      const languagesById = new Map(
        languages.map((language) => [language.id, language])
      )
      return ids.map((id) => languagesById.get(id) ?? null)
    })
)

/**
 * A Language by id, batched per request. Resolves entity references and
 * LanguageName.language.
 */
export async function loadLanguage(
  context: object,
  id: string
): Promise<Language | null> {
  return await languageLoaders(context).load(id)
}

/** Forget a cached Language after updating it, as clearLanguageNames does. */
export function clearLanguage(context: object, id: string): void {
  languageLoaders(context).clear(id)
}

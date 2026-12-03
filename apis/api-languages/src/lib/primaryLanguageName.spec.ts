import { prismaMock } from '../../test/prismaMock'

import {
  ENGLISH_LANGUAGE_ID,
  LanguageNameRow,
  applyPrimaryNameFixes,
  demoteNonEnglishPrimaryNames,
  planPrimaryNameFixes
} from './primaryLanguageName'

function name(
  id: string,
  parentLanguageId: string,
  languageId: string,
  primary: boolean
): LanguageNameRow {
  return { id, parentLanguageId, languageId, primary }
}

function applyPlan(
  names: LanguageNameRow[],
  plan: ReturnType<typeof planPrimaryNameFixes>
): LanguageNameRow[] {
  return names.map((row) => ({
    ...row,
    primary: plan.promoteIds.includes(row.id)
      ? true
      : plan.demoteIds.includes(row.id)
        ? false
        : row.primary
  }))
}

describe('planPrimaryNameFixes', () => {
  it('leaves no language with more than one primary name', () => {
    const names = [
      name('en-fr', '496', ENGLISH_LANGUAGE_ID, true),
      name('fr-fr', '496', '496', true),
      name('en-de', '1', ENGLISH_LANGUAGE_ID, false),
      name('de-de', '1', '1', true),
      name('en-es', '2', ENGLISH_LANGUAGE_ID, true),
      name('es-es', '2', '2', false),
      name('en-en', ENGLISH_LANGUAGE_ID, ENGLISH_LANGUAGE_ID, true)
    ]

    const fixed = applyPlan(names, planPrimaryNameFixes(names))

    const primariesByParent = new Map<string, string[]>()
    for (const row of fixed.filter(({ primary }) => primary)) {
      primariesByParent.set(row.parentLanguageId, [
        ...(primariesByParent.get(row.parentLanguageId) ?? []),
        row.languageId
      ])
    }
    expect(primariesByParent.size).toBe(4)
    for (const languageIds of primariesByParent.values()) {
      expect(languageIds).toEqual([ENGLISH_LANGUAGE_ID])
    }
  })

  it('demotes the autonym and promotes a non-primary English name', () => {
    expect(
      planPrimaryNameFixes([
        name('en', '1', ENGLISH_LANGUAGE_ID, false),
        name('auto', '1', '1', true)
      ])
    ).toEqual({
      demoteIds: ['auto'],
      promoteIds: ['en'],
      unresolvedParentIds: []
    })
  })

  it('leaves a language without an English name untouched and reports it', () => {
    expect(
      planPrimaryNameFixes([
        name('a', '3', '3', true),
        name('b', '3', '9', true)
      ])
    ).toEqual({ demoteIds: [], promoteIds: [], unresolvedParentIds: ['3'] })
  })
})

describe('demoteNonEnglishPrimaryNames', () => {
  it('demotes every non-English primary name of the language', async () => {
    await demoteNonEnglishPrimaryNames('496')

    expect(prismaMock.languageName.updateMany).toHaveBeenCalledWith({
      where: {
        parentLanguageId: '496',
        languageId: { not: ENGLISH_LANGUAGE_ID },
        primary: true
      },
      data: { primary: false }
    })
  })
})

describe('applyPrimaryNameFixes', () => {
  const plan = {
    demoteIds: ['auto'],
    promoteIds: Array.from({ length: 5_001 }, (_, index) => `en-${index}`),
    unresolvedParentIds: []
  }

  beforeEach(() => {
    prismaMock.$transaction.mockImplementation(
      async (callback) => await callback(prismaMock)
    )
  })

  it('writes in chunks inside one transaction with a long timeout', async () => {
    prismaMock.languageName.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 5_000 })
      .mockResolvedValueOnce({ count: 1 })

    await expect(applyPrimaryNameFixes(plan)).resolves.toEqual({
      demoted: 1,
      promoted: 5_001
    })
    expect(prismaMock.languageName.updateMany).toHaveBeenCalledTimes(3)
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 600_000,
      maxWait: 30_000
    })
  })

  it('throws inside the transaction when a count falls short', async () => {
    prismaMock.languageName.updateMany.mockResolvedValue({ count: 0 })

    await expect(applyPrimaryNameFixes(plan)).rejects.toThrow(
      'Aborted, nothing written'
    )
  })
})

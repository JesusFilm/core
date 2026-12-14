import { prismaMock } from '../../test/prismaMock'
import { ENGLISH_LANGUAGE_ID } from '../lib/primaryLanguageName'

import {
  extractWessRowArray,
  normalizeLanguageSlugBase,
  normalizeWessLanguageRow
} from './wess-language-parsers'
import { runWessLanguagesImport } from './wess-languages-import'

describe('extractWessRowArray', () => {
  const row = { id: '529', name: 'English' }

  it('returns a top-level object array as row objects', () => {
    expect(extractWessRowArray([row])).toEqual([row])
  })

  it('unwraps { data: [...] }', () => {
    expect(extractWessRowArray({ data: [row] })).toEqual([row])
  })

  it('unwraps { rows: [...] }', () => {
    expect(extractWessRowArray({ rows: [row] })).toEqual([row])
  })

  it('unwraps stringified JSON array', () => {
    expect(extractWessRowArray(JSON.stringify([row]))).toEqual([row])
  })

  it('converts tabular [header, ...data] to objects', () => {
    expect(
      extractWessRowArray([
        ['id', 'name'],
        ['529', 'English']
      ])
    ).toEqual([{ id: '529', name: 'English' }])
  })

  it('treats a single object with an id as one row', () => {
    expect(extractWessRowArray({ id: '1', name: 'A' })).toEqual([
      { id: '1', name: 'A' }
    ])
  })

  it('treats a single WESS row with LAN_NO as one row', () => {
    expect(extractWessRowArray({ LAN_NO: 185035, LAN_NAME: 'Wekais' })).toEqual(
      [{ LAN_NO: 185035, LAN_NAME: 'Wekais' }]
    )
  })

  it('throws on unsupported object shapes', () => {
    expect(() => extractWessRowArray({ foo: 1, bar: 2 })).toThrow(
      'Unexpected WESS response: unsupported object shape'
    )
  })
})

describe('normalizeLanguageSlugBase', () => {
  it('lowercases and turns spaces into hyphens', () => {
    expect(normalizeLanguageSlugBase('Albarradas Sign Language')).toBe(
      'albarradas-sign-language'
    )
  })

  it('turns commas and spaces into single hyphens and trims', () => {
    expect(normalizeLanguageSlugBase('  Foo ,  Bar  ')).toBe('foo-bar')
  })

  it('turns underscores and punctuation into hyphens', () => {
    expect(normalizeLanguageSlugBase('Sign_Language (draft)')).toBe(
      'sign-language-draft'
    )
  })

  it('returns empty string for blank input', () => {
    expect(normalizeLanguageSlugBase('   ')).toBe('')
  })
})

describe('normalizeWessLanguageRow', () => {
  it('maps WESS LAN_NO / LAN_NAME / ISO_CODE fields', () => {
    const normalized = normalizeWessLanguageRow({
      LAN_NO: 185035,
      LAN_NAME: 'Wekais',
      ISO_CODE: null,
      COUNTRY_CODE: 'TL'
    })
    expect(normalized).toEqual({
      id: '185035',
      name: 'Wekais',
      nativeName: null,
      bcp47: null,
      iso3: null,
      slug: null,
      hasVideos: null
    })
  })

  it('maps NATIVE_LAN_NAME to nativeName, null when blank', () => {
    expect(
      normalizeWessLanguageRow({ LAN_NO: 1, NATIVE_LAN_NAME: ' Español ' })
        ?.nativeName
    ).toBe('Español')
    expect(
      normalizeWessLanguageRow({ LAN_NO: 1, NATIVE_LAN_NAME: '  ' })?.nativeName
    ).toBeNull()
  })

  it('prefers id over languageId when both exist', () => {
    const normalized = normalizeWessLanguageRow({
      languageId: 'L',
      id: 'I'
    })
    expect(normalized?.id).toBe('I')
  })

  it('lower-cases bcp47 and iso3', () => {
    const normalized = normalizeWessLanguageRow({
      id: '1',
      bcp47: 'EN-US',
      iso3: 'ENG'
    })
    expect(normalized?.bcp47).toBe('en-us')
    expect(normalized?.iso3).toBe('eng')
  })

  it('returns null when id is missing', () => {
    expect(normalizeWessLanguageRow({ name: 'x' })).toBeNull()
  })
})

describe('runWessLanguagesImport', () => {
  beforeEach(() => {
    vi.stubEnv('WESS_API_TOKEN', 'token')
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify([{ LAN_NO: 999, LAN_NAME: 'Test Language' }])
          )
        )
    )
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('demotes other primary names only after writing the English name', async () => {
    await runWessLanguagesImport()

    expect(prismaMock.languageName.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          parentLanguageId_languageId: {
            parentLanguageId: '999',
            languageId: ENGLISH_LANGUAGE_ID
          }
        },
        create: expect.objectContaining({
          value: 'Test Language',
          primary: true
        }),
        update: expect.objectContaining({
          value: 'Test Language',
          primary: true
        })
      })
    )
    expect(prismaMock.languageName.updateMany).toHaveBeenCalledWith({
      where: {
        parentLanguageId: '999',
        languageId: { not: ENGLISH_LANGUAGE_ID },
        primary: true
      },
      data: { primary: false }
    })

    const englishUpsertOrder =
      prismaMock.languageName.upsert.mock.invocationCallOrder[0]
    const demoteOrder =
      prismaMock.languageName.updateMany.mock.invocationCallOrder[0]
    expect(englishUpsertOrder).toBeLessThan(demoteOrder)
  })

  it('does not demote names for the English language itself', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify([
          { LAN_NO: Number(ENGLISH_LANGUAGE_ID), LAN_NAME: 'English' }
        ])
      )
    )

    await runWessLanguagesImport()

    expect(prismaMock.languageName.upsert).not.toHaveBeenCalled()
    expect(prismaMock.languageName.updateMany).not.toHaveBeenCalled()
  })

  it('writes the autonym as a non-primary name and never flips primary on update', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify([
          { LAN_NO: 999, LAN_NAME: 'Test Language', NATIVE_LAN_NAME: 'Prueba' }
        ])
      )
    )

    await runWessLanguagesImport()

    expect(prismaMock.languageName.upsert).toHaveBeenCalledWith({
      where: {
        parentLanguageId_languageId: {
          parentLanguageId: '999',
          languageId: '999'
        }
      },
      create: {
        parentLanguageId: '999',
        languageId: '999',
        value: 'Prueba',
        primary: false
      },
      update: { value: 'Prueba' }
    })
  })

  it('never sets hasVideos back to false on an existing language', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify([
          { LAN_NO: 999, LAN_NAME: 'Test Language', hasVideos: false }
        ])
      )
    )

    await runWessLanguagesImport()

    const upsert = prismaMock.language.upsert.mock.calls[0][0]
    expect(upsert.update).not.toHaveProperty('hasVideos')
    expect(upsert.create).toEqual(
      expect.objectContaining({ hasVideos: false })
    )
  })

  it('promotes hasVideos to true on an existing language', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify([
          { LAN_NO: 999, LAN_NAME: 'Test Language', hasVideos: true }
        ])
      )
    )

    await runWessLanguagesImport()

    expect(prismaMock.language.upsert.mock.calls[0][0].update).toEqual(
      expect.objectContaining({ hasVideos: true })
    )
  })

  it('skips the autonym when NATIVE_LAN_NAME is absent', async () => {
    await runWessLanguagesImport()

    expect(prismaMock.languageName.upsert).toHaveBeenCalledTimes(1)
  })
})

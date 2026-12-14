import { parse } from 'graphql'
import omit from 'lodash/omit'

import {
  Language,
  LanguageName,
  LanguageRole
} from '@core/prisma/languages/client'
import { graphql } from '@core/shared/gql'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { cache } from '../../yoga'

import { audioPreview, language, languageName } from './language.mock'

const LANGUAGE_QUERY = graphql(`
  query Language($languageId: ID, $primary: Boolean) {
    language(id: "529") {
      id
      updatedAt
      bcp47
      iso3
      slug
      name(languageId: $languageId, primary: $primary) {
        value
        primary
      }
      audioPreview {
        value
        duration
        size
        bitrate
        codec
        language {
          id
        }
      }
    }
  }
`)

const LANGUAGES_QUERY = graphql(`
  query Languages($where: LanguagesFilter, $term: String) {
    languages(where: $where, term: $term) {
      id
      updatedAt
      bcp47
      iso3
      slug
    }
  }
`)

const LANGUAGES_COUNT_QUERY = graphql(`
  query LanguagesCount($where: LanguagesFilter, $term: String) {
    languagesCount(where: $where, term: $term)
  }
`)

const ADMIN_LANGUAGES_QUERY = graphql(`
  query AdminLanguages($where: AdminLanguagesFilter, $term: String) {
    adminLanguages(where: $where, term: $term) {
      id
      updatedAt
      bcp47
      iso3
      slug
    }
  }
`)

const ADMIN_LANGUAGES_COUNT_QUERY = graphql(`
  query AdminLanguagesCount($where: AdminLanguagesFilter, $term: String) {
    adminLanguagesCount(where: $where, term: $term)
  }
`)

const LANGUAGE_UPDATE_MUTATION = parse(`
  mutation LanguageUpdate($input: LanguageUpdateInput!) {
    languageUpdate(input: $input) {
      id
      bcp47
      iso3
    }
  }
`)

const LANGUAGE_NAME_UPDATE_MUTATION = parse(`
  mutation LanguageNameUpdate($input: LanguageNameUpdateInput!) {
    languageNameUpdate(input: $input) {
      id
      name {
        id
        value
        languageId
        primary
      }
    }
  }
`)

describe('language', () => {
  const client = getClient()

  afterEach(async () => {
    await cache.invalidate([{ typename: 'Language' }])
  })

  it('should query language with defaults', async () => {
    prismaMock.language.findUnique.mockResolvedValue({
      ...language,
      audioPreview: {
        ...audioPreview,
        language
      }
    } as unknown as Language)
    prismaMock.languageName.findMany.mockResolvedValue(languageName)

    const data = await client({
      document: LANGUAGE_QUERY
    })

    expect(prismaMock.language.findUnique).toHaveBeenCalledWith({
      where: {
        id: '529'
      },
      include: {
        audioPreview: {
          include: {
            language: true
          }
        }
      }
    })
    expect(prismaMock.languageName.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { parentLanguageId: { in: [language.id] } },
          { OR: [{ languageId: '529' }, { primary: true }] }
        ]
      },
      orderBy: { primary: 'desc' }
    })
    expect(data).toHaveProperty('data.language', {
      ...omit(language, ['createdAt', 'hasVideos']),
      updatedAt: language.updatedAt.toISOString(),
      name: languageName.map((languageName) =>
        omit(languageName, ['id', 'languageId', 'parentLanguageId'])
      ),
      audioPreview: {
        ...omit(audioPreview, 'languageId', 'updatedAt'),
        language: { id: audioPreview.languageId }
      }
    })
  })

  it('should query language', async () => {
    prismaMock.language.findUnique.mockResolvedValue({
      ...language,
      audioPreview: {
        ...audioPreview,
        language: { id: audioPreview.languageId }
      }
    } as unknown as Language)
    prismaMock.languageName.findMany.mockResolvedValue(languageName)

    const data = await client({
      document: LANGUAGE_QUERY,
      variables: {
        languageId: '529',
        primary: true
      }
    })

    expect(prismaMock.language.findUnique).toHaveBeenCalledWith({
      where: {
        id: '529'
      },
      include: {
        audioPreview: {
          include: {
            language: true
          }
        }
      }
    })
    expect(prismaMock.languageName.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { parentLanguageId: { in: [language.id] } },
          { OR: [{ languageId: '529' }, { primary: true }] }
        ]
      },
      orderBy: { primary: 'desc' }
    })
    expect(data).toHaveProperty('data.language', {
      ...omit(language, ['createdAt', 'hasVideos']),
      updatedAt: language.updatedAt.toISOString(),
      name: languageName.map((languageName) =>
        omit(languageName, ['id', 'languageId', 'parentLanguageId'])
      ),
      audioPreview: {
        ...omit(audioPreview, 'languageId', 'updatedAt'),
        language: { id: audioPreview.languageId }
      }
    })
  })

  it('should return null when no country found', async () => {
    prismaMock.language.findUnique.mockResolvedValue(null)
    const data = await client({
      document: LANGUAGE_QUERY
    })
    expect(data).toHaveProperty('data.language', null)
  })
})

describe('languageUpdate', () => {
  const authClient = getClient({
    headers: {
      authorization: 'token'
    }
  })

  it('should update language codes', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.language.update.mockResolvedValue({
      ...language,
      bcp47: 'zh-Hans',
      iso3: 'zho'
    })

    const data = await authClient({
      document: LANGUAGE_UPDATE_MUTATION,
      variables: {
        input: {
          id: language.id,
          bcp47: ' zh-Hans ',
          iso3: ' zho '
        }
      }
    })

    expect(prismaMock.language.update).toHaveBeenCalledWith({
      where: { id: language.id },
      data: { bcp47: 'zh-Hans', iso3: 'zho' }
    })
    expect(data).toHaveProperty('data.languageUpdate', {
      id: language.id,
      bcp47: 'zh-Hans',
      iso3: 'zho'
    })
  })
})

describe('languageNameUpdate', () => {
  const authClient = getClient({
    headers: {
      authorization: 'token'
    }
  })

  beforeEach(() => {
    prismaMock.$transaction.mockImplementation(
      async (callback) => await callback(prismaMock)
    )
  })

  it('should update the selected language name', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.languageName.findFirst.mockResolvedValue(languageName[1])
    prismaMock.languageName.update.mockResolvedValue({
      ...languageName[1],
      value: 'Mandarin Chinese'
    })
    prismaMock.language.findUniqueOrThrow.mockResolvedValue(language)
    prismaMock.languageName.findMany.mockResolvedValue([
      languageName[0],
      { ...languageName[1], value: 'Mandarin Chinese' }
    ])

    const data = await authClient({
      document: LANGUAGE_NAME_UPDATE_MUTATION,
      variables: {
        input: {
          languageId: language.id,
          nameLanguageId: '529',
          value: ' Mandarin Chinese '
        }
      }
    })

    expect(prismaMock.languageName.findFirst).toHaveBeenCalledWith({
      where: {
        parentLanguageId: language.id,
        languageId: '529'
      },
      select: { id: true }
    })
    expect(prismaMock.languageName.update).toHaveBeenCalledWith({
      where: { id: languageName[1].id },
      data: { value: 'Mandarin Chinese', primary: true }
    })
    expect(prismaMock.languageName.updateMany).toHaveBeenCalledWith({
      where: {
        parentLanguageId: language.id,
        languageId: { not: '529' },
        primary: true
      },
      data: { primary: false }
    })
    expect(prismaMock.language.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: language.id }
    })
    expect(data).toHaveProperty('data.languageNameUpdate', {
      id: language.id,
      name: [
        omit(languageName[0], ['parentLanguageId']),
        omit({ ...languageName[1], value: 'Mandarin Chinese' }, [
          'parentLanguageId'
        ])
      ]
    })
  })

  it('should create a missing selected language name', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.languageName.findFirst.mockResolvedValue(null)
    prismaMock.languageName.create.mockResolvedValue({
      ...languageName[1],
      value: 'Mandarin Chinese'
    })
    prismaMock.language.findUniqueOrThrow.mockResolvedValue(language)
    prismaMock.languageName.findMany.mockResolvedValue([
      languageName[0],
      { ...languageName[1], value: 'Mandarin Chinese' }
    ])

    await authClient({
      document: LANGUAGE_NAME_UPDATE_MUTATION,
      variables: {
        input: {
          languageId: language.id,
          nameLanguageId: '529',
          value: ' Mandarin Chinese '
        }
      }
    })

    expect(prismaMock.languageName.create).toHaveBeenCalledWith({
      data: {
        parentLanguageId: language.id,
        languageId: '529',
        primary: true,
        value: 'Mandarin Chinese'
      }
    })
  })

  it('should demote a primary autonym when creating the English name', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.languageName.findFirst.mockResolvedValue(null)
    prismaMock.languageName.create.mockResolvedValue({
      ...languageName[1],
      value: 'Mandarin Chinese'
    })
    prismaMock.language.findUniqueOrThrow.mockResolvedValue(language)
    prismaMock.languageName.findMany.mockResolvedValue([
      languageName[0],
      { ...languageName[1], value: 'Mandarin Chinese' }
    ])

    await authClient({
      document: LANGUAGE_NAME_UPDATE_MUTATION,
      variables: {
        input: {
          languageId: language.id,
          nameLanguageId: '529',
          value: 'Mandarin Chinese'
        }
      }
    })

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    expect(prismaMock.languageName.updateMany).toHaveBeenCalledWith({
      where: {
        parentLanguageId: language.id,
        languageId: { not: '529' },
        primary: true
      },
      data: { primary: false }
    })
  })

  it('should create a missing native language name', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.languageName.findFirst.mockResolvedValue(null)
    prismaMock.languageName.count.mockResolvedValue(1)
    prismaMock.languageName.create.mockResolvedValue({
      ...languageName[0],
      value: '普通話'
    })
    prismaMock.language.findUniqueOrThrow.mockResolvedValue(language)
    prismaMock.languageName.findMany.mockResolvedValue([
      { ...languageName[0], value: '普通話' }
    ])

    await authClient({
      document: LANGUAGE_NAME_UPDATE_MUTATION,
      variables: {
        input: {
          languageId: language.id,
          value: ' 普通話 '
        }
      }
    })

    expect(prismaMock.languageName.create).toHaveBeenCalledWith({
      data: {
        parentLanguageId: language.id,
        languageId: language.id,
        primary: false,
        value: '普通話'
      }
    })
    expect(prismaMock.languageName.updateMany).not.toHaveBeenCalled()
  })

  it('should make a new native name primary when the language has no primary name', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.languageName.findFirst.mockResolvedValue(null)
    prismaMock.languageName.count.mockResolvedValue(0)
    prismaMock.languageName.create.mockResolvedValue({
      ...languageName[0],
      value: '普通話'
    })
    prismaMock.language.findUniqueOrThrow.mockResolvedValue(language)
    prismaMock.languageName.findMany.mockResolvedValue([
      { ...languageName[0], value: '普通話' }
    ])

    await authClient({
      document: LANGUAGE_NAME_UPDATE_MUTATION,
      variables: {
        input: {
          languageId: language.id,
          value: ' 普通話 '
        }
      }
    })

    expect(prismaMock.languageName.count).toHaveBeenCalledWith({
      where: { parentLanguageId: language.id, primary: true }
    })
    expect(prismaMock.languageName.create).toHaveBeenCalledWith({
      data: {
        parentLanguageId: language.id,
        languageId: language.id,
        primary: true,
        value: '普通話'
      }
    })
    expect(prismaMock.languageName.updateMany).not.toHaveBeenCalled()
  })

  it('should return the names written by each aliased update in one mutation', async () => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
    prismaMock.languageName.findFirst.mockResolvedValue(languageName[1])
    prismaMock.language.findUniqueOrThrow.mockResolvedValue(language)
    prismaMock.languageName.findMany
      .mockResolvedValueOnce([{ ...languageName[1], value: 'First' }])
      .mockResolvedValueOnce([{ ...languageName[1], value: 'Second' }])

    const data = await authClient({
      document: parse(`
        mutation LanguageNameUpdateTwice(
          $first: LanguageNameUpdateInput!
          $second: LanguageNameUpdateInput!
        ) {
          first: languageNameUpdate(input: $first) {
            name {
              value
            }
          }
          second: languageNameUpdate(input: $second) {
            name {
              value
            }
          }
        }
      `),
      variables: {
        first: {
          languageId: language.id,
          nameLanguageId: '529',
          value: 'First'
        },
        second: {
          languageId: language.id,
          nameLanguageId: '529',
          value: 'Second'
        }
      }
    })

    expect(data).toHaveProperty('data', {
      first: { name: [{ value: 'First' }] },
      second: { name: [{ value: 'Second' }] }
    })
    expect(prismaMock.languageName.findMany).toHaveBeenCalledTimes(2)
  })
})

describe('languages', () => {
  const client = getClient()

  afterEach(async () => {
    await cache.invalidate([{ typename: 'Language' }])
  })

  it('should query languages with default hasVideos filter', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    await client({
      document: LANGUAGES_QUERY
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      where: {
        hasVideos: true,
        updatedAt: undefined
      }
    })
  })

  it('should query languages with updatedAt filter', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    const updatedSince = '2021-01-01T00:00:00.000Z'
    const data = await client({
      document: LANGUAGES_QUERY,
      variables: {
        where: { updatedAt: { gte: updatedSince } }
      }
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      where: {
        hasVideos: true,
        updatedAt: { gte: new Date(updatedSince) }
      }
    })
    expect(data).toHaveProperty('data.languages', [
      {
        ...omit(language, ['createdAt', 'hasVideos']),
        updatedAt: language.updatedAt.toISOString()
      }
    ])
  })

  it('should query languages with ids, bcp47, and iso3 filters while preserving default hasVideos filter', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    await client({
      document: LANGUAGES_QUERY,
      variables: {
        where: {
          ids: ['529'],
          bcp47: ['en'],
          iso3: ['eng']
        }
      }
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['529'] },
        bcp47: { in: ['en'] },
        iso3: { in: ['eng'] },
        hasVideos: true,
        updatedAt: undefined
      }
    })
  })

  it('should query languages by language name search term', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    await client({
      document: LANGUAGES_QUERY,
      variables: { term: 'eng' }
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      where: {
        hasVideos: true,
        updatedAt: undefined,
        name: {
          some: {
            value: { contains: 'eng', mode: 'insensitive' }
          }
        }
      }
    })
  })
})

describe('languagesCount', () => {
  const client = getClient()

  afterEach(async () => {
    await cache.invalidate([{ typename: 'Language' }])
  })

  it('should query languagesCount with updatedAt filter', async () => {
    prismaMock.language.count.mockResolvedValue(5)

    const updatedSince = '2021-01-01T00:00:00.000Z'
    const data = await client({
      document: LANGUAGES_COUNT_QUERY,
      variables: {
        where: { updatedAt: { gte: updatedSince } }
      }
    })

    expect(prismaMock.language.count).toHaveBeenCalledWith({
      where: {
        hasVideos: true,
        updatedAt: { gte: new Date(updatedSince) }
      }
    })
    expect(data).toHaveProperty('data.languagesCount', 5)
  })

  it('should count languages by language name search term', async () => {
    prismaMock.language.count.mockResolvedValue(5)

    await client({
      document: LANGUAGES_COUNT_QUERY,
      variables: { term: '123' }
    })

    expect(prismaMock.language.count).toHaveBeenCalledWith({
      where: {
        hasVideos: true,
        updatedAt: undefined,
        name: {
          some: {
            value: { contains: '123', mode: 'insensitive' }
          }
        }
      }
    })
  })
})

describe('adminLanguages', () => {
  const authClient = getClient({
    headers: {
      authorization: 'token'
    }
  })

  beforeEach(() => {
    prismaMock.userLanguageRole.findUnique.mockResolvedValue({
      id: 'roleId',
      userId: 'id',
      roles: [LanguageRole.publisher]
    })
  })

  afterEach(async () => {
    await cache.invalidate([{ typename: 'Language' }])
  })

  it('should query admin languages without default hasVideos filter', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    await authClient({
      document: ADMIN_LANGUAGES_QUERY
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      orderBy: { id: 'asc' },
      where: {
        updatedAt: undefined
      }
    })
  })

  it('should query admin languages with hasVideos filter', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    await authClient({
      document: ADMIN_LANGUAGES_QUERY,
      variables: { where: { hasVideos: false } }
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      orderBy: { id: 'asc' },
      where: {
        hasVideos: false,
        updatedAt: undefined
      }
    })
  })

  it('should query admin languages by language name or id prefix search term', async () => {
    prismaMock.language.findMany.mockResolvedValue([language])

    await authClient({
      document: ADMIN_LANGUAGES_QUERY,
      variables: { term: 'eng' }
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      orderBy: { id: 'asc' },
      where: {
        updatedAt: undefined,
        OR: [
          { id: { startsWith: 'eng' } },
          {
            name: {
              some: {
                value: { contains: 'eng', mode: 'insensitive' }
              }
            }
          }
        ]
      }
    })
  })

  it('should count admin languages without default hasVideos filter', async () => {
    prismaMock.language.count.mockResolvedValue(5)

    await authClient({
      document: ADMIN_LANGUAGES_COUNT_QUERY
    })

    expect(prismaMock.language.count).toHaveBeenCalledWith({
      where: {
        updatedAt: undefined
      }
    })
  })

  it('should count admin languages with hasVideos filter', async () => {
    prismaMock.language.count.mockResolvedValue(3)

    await authClient({
      document: ADMIN_LANGUAGES_COUNT_QUERY,
      variables: { where: { hasVideos: true } }
    })

    expect(prismaMock.language.count).toHaveBeenCalledWith({
      where: {
        hasVideos: true,
        updatedAt: undefined
      }
    })
  })

  it('should reject unauthenticated admin language query', async () => {
    const client = getClient()
    const data = (await client({
      document: ADMIN_LANGUAGES_QUERY
    })) as { data: null; errors?: Array<{ message: string }> }

    expect(data).toHaveProperty('data', null)
    expect(data.errors?.[0].message).toBe(
      'Not authorized to resolve Query.adminLanguages'
    )
  })
})

describe('language name batching', () => {
  const client = getClient()

  // Answers languageName.findMany the way the database would: only rows for
  // the requested parent languages that match one of the OR conditions.
  function mockLanguageNameRows(rows: LanguageName[]): void {
    prismaMock.languageName.findMany.mockImplementation(((args: {
      where: {
        AND: [
          { parentLanguageId: { in: string[] } },
          { OR: Array<Partial<LanguageName>> }
        ]
      }
    }) => {
      const [{ parentLanguageId }, { OR }] = args.where.AND
      return Promise.resolve(
        rows.filter(
          (row) =>
            parentLanguageId.in.includes(row.parentLanguageId) &&
            OR.some((condition) =>
              Object.entries(condition).every(
                ([field, value]) => row[field as keyof LanguageName] === value
              )
            )
        )
      )
    }) as unknown as typeof prismaMock.languageName.findMany)
  }

  const french = { ...language, id: '496', bcp47: 'fr', slug: 'french' }
  const names = [
    { ...languageName[0], parentLanguageId: language.id },
    {
      id: '3',
      parentLanguageId: french.id,
      value: 'Français',
      primary: true,
      languageId: french.id
    }
  ]

  it('loads aliased name selections with one query per argument set', async () => {
    prismaMock.language.findMany.mockResolvedValue([language, french])
    mockLanguageNameRows(names)

    const data = await client({
      document: parse(`
        query {
          languages {
            id
            name { value }
            nameNative: name(primary: true) { value }
            fallbackName: name(languageId: "496") { value }
          }
        }
      `)
    })

    expect(prismaMock.languageName.findMany).toHaveBeenCalledTimes(3)
    expect(prismaMock.languageName.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { parentLanguageId: { in: [language.id, french.id] } },
          { OR: [{ primary: true }] }
        ]
      },
      orderBy: { primary: 'desc' }
    })
    expect(prismaMock.languageName.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { parentLanguageId: { in: [language.id, french.id] } },
          { OR: [{ languageId: '496' }] }
        ]
      },
      orderBy: { primary: 'desc' }
    })
    expect(data).toHaveProperty('data.languages', [
      {
        id: language.id,
        name: [{ value: '普通話' }],
        nameNative: [{ value: '普通話' }],
        fallbackName: []
      },
      {
        id: french.id,
        name: [{ value: 'Français' }],
        nameNative: [{ value: 'Français' }],
        fallbackName: [{ value: 'Français' }]
      }
    ])
  })

  it('resolves Language entities and their names with one query each', async () => {
    prismaMock.language.findMany.mockResolvedValue([language, french])
    prismaMock.languageName.findMany.mockResolvedValue(names)

    const data = await client({
      document: parse(`
        query ($representations: [_Any!]!) {
          _entities(representations: $representations) {
            ... on Language {
              id
              name { value }
            }
          }
        }
      `),
      variables: {
        representations: [
          { __typename: 'Language', id: language.id },
          { __typename: 'Language', id: french.id },
          { __typename: 'Language', id: 'missing' }
        ]
      }
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledTimes(1)
    expect(prismaMock.language.findMany).toHaveBeenCalledWith({
      where: { id: { in: [language.id, french.id, 'missing'] } }
    })
    expect(prismaMock.language.findUnique).not.toHaveBeenCalled()
    expect(prismaMock.languageName.findMany).toHaveBeenCalledTimes(1)
    expect(data).toHaveProperty('data._entities', [
      { id: language.id, name: [{ value: '普通話' }] },
      { id: french.id, name: [{ value: 'Français' }] },
      null
    ])
  })

  it('loads the languages of selected names with one query', async () => {
    prismaMock.language.findMany
      .mockResolvedValueOnce([language, french])
      .mockResolvedValueOnce([french])
    prismaMock.languageName.findMany.mockResolvedValue([
      { ...names[0], languageId: french.id },
      names[1]
    ])

    const data = await client({
      document: parse(`
        query {
          languages {
            id
            name { value language { id bcp47 } }
          }
        }
      `)
    })

    expect(prismaMock.language.findMany).toHaveBeenCalledTimes(2)
    expect(prismaMock.language.findMany).toHaveBeenLastCalledWith({
      where: { id: { in: [french.id] } }
    })
    expect(prismaMock.languageName.findUniqueOrThrow).not.toHaveBeenCalled()
    expect(data).toHaveProperty('data.languages', [
      {
        id: language.id,
        name: [{ value: '普通話', language: { id: french.id, bcp47: 'fr' } }]
      },
      {
        id: french.id,
        name: [{ value: 'Français', language: { id: french.id, bcp47: 'fr' } }]
      }
    ])
  })
})

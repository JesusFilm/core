import { vi } from 'vitest'

import { Prisma, Video, prisma } from '@core/prisma/media/client'

import { prismaMock } from '../../../../test/prismaMock'
import { videoCacheReset } from '../../../lib/videoCacheReset'
import { enqueueVideoAlgoliaSync } from '../../../workers/videoAlgoliaSync'

import {
  addLanguageToVideo,
  findContainerParentIds,
  removeLanguageFromVideoIfUnused,
  updateParentCollectionLanguages,
  updateVideoAvailableLanguages
} from './updateAvailableLanguages'

vi.mock('../../../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn(),
  videoOnlyScope: {
    syncVideoRecord: true,
    syncAllVariants: false,
    syncPublishedFlag: false,
    dirtyVariantIds: [],
    deletedVariantIds: []
  }
}))

vi.mock('../../../lib/videoCacheReset', () => ({
  videoCacheReset: vi.fn()
}))

const mockedEnqueueVideoAlgoliaSync = vi.mocked(enqueueVideoAlgoliaSync)
const mockedVideoCacheReset = vi.mocked(videoCacheReset)

type AvailableLanguagesVideoPayload = Prisma.VideoGetPayload<{
  select: {
    label: true
    variants: { select: { languageId: true } }
    children: { select: { availableLanguages: true } }
  }
}>

type ContainerParentPayload = Prisma.VideoGetPayload<{
  select: { id: true }
}>

// prismaMock is typed against the full Video model, but every function under
// test reads only the columns its own `select` asked for. These helpers take
// the selected-payload type — so a fixture that drifts from the `select` in
// updateAvailableLanguages.ts is a compile error — and confine the widening
// the deep mock's signature forces to one place per query.
function mockCalculateAvailableLanguagesQuery(
  video: AvailableLanguagesVideoPayload
): void {
  prismaMock.video.findUnique.mockResolvedValue(video as unknown as Video)
}

function mockContainerParentQuery(parents: ContainerParentPayload[]): void {
  prismaMock.video.findMany.mockResolvedValueOnce(parents as unknown as Video[])
}

// Asserts the first raw query was the Video row lock and that it ran before
// the first video read; returns the values bound into it.
function expectVideoRowLockedBeforeRead(): unknown[] {
  const [sqlParts, ...values] = prismaMock.$queryRaw.mock.calls[0] as [
    readonly string[],
    ...unknown[]
  ]
  expect(sqlParts.join('?')).toBe(
    'SELECT id FROM "Video" WHERE id = ? FOR NO KEY UPDATE'
  )
  expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
    prismaMock.video.findUnique.mock.invocationCallOrder[0]
  )
  return values
}

type CallerTransactionOption = NonNullable<
  Parameters<typeof updateVideoAvailableLanguages>[1]
>['client']

const containerParents: ContainerParentPayload[] = [
  { id: 'parent-1' },
  { id: 'parent-2' }
]

describe('updateVideoAvailableLanguages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCalculateAvailableLanguagesQuery({
      label: 'series',
      variants: [],
      children: []
    })
    // updateVideoAvailableLanguages ignores the update() result
    prismaMock.video.update.mockResolvedValue({} as unknown as Video)
    prismaMock.$queryRaw.mockResolvedValue([{ id: 'video-id' }])
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) =>
        await callback(prismaMock)
    )
    mockedVideoCacheReset.mockResolvedValue(undefined)
  })

  // These pin the shape of the fix -- lock, then read, then write, all in one
  // transaction -- not the race itself: a mocked client has no concurrency.
  // updateAvailableLanguages.race.spec.ts runs the interleaving against a
  // real Postgres.
  it('locks the Video row, then reads, then writes, inside one transaction', async () => {
    mockCalculateAvailableLanguagesQuery({
      label: 'featureFilm',
      variants: [{ languageId: '21028' }, { languageId: '529' }],
      children: [{ availableLanguages: ['19372', '529'] }]
    })

    const result = await updateVideoAvailableLanguages('video-id')

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    expect(expectVideoRowLockedBeforeRead()).toEqual(['video-id'])
    expect(
      prismaMock.video.findUnique.mock.invocationCallOrder[0]
    ).toBeLessThan(prismaMock.video.update.mock.invocationCallOrder[0])

    expect(prismaMock.video.update).toHaveBeenCalledWith({
      where: { id: 'video-id' },
      data: { availableLanguages: { set: ['529', '19372', '21028'] } }
    })
    expect(result).toEqual(['529', '19372', '21028'])
  })

  it('syncs Algolia and resets the cache only after the transaction commits', async () => {
    let inTransaction = false
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => {
        inTransaction = true
        try {
          return await callback(prismaMock)
        } finally {
          inTransaction = false
        }
      }
    )
    const sideEffectsInTransaction: boolean[] = []
    mockedEnqueueVideoAlgoliaSync.mockImplementation(async () => {
      sideEffectsInTransaction.push(inTransaction)
    })
    mockedVideoCacheReset.mockImplementation(async () => {
      sideEffectsInTransaction.push(inTransaction)
    })

    await updateVideoAvailableLanguages('video-id')

    expect(sideEffectsInTransaction).toEqual([false, false])
  })

  it("runs on the caller's transaction instead of opening one when given a client", async () => {
    // The deep mock stands in for the transaction client the caller holds.
    const callerTransaction = prismaMock as unknown as Prisma.TransactionClient

    await updateVideoAvailableLanguages('video-id', {
      client: callerTransaction,
      skipAlgolia: true,
      skipCache: true
    })

    expect(prismaMock.$transaction).not.toHaveBeenCalled()
    expectVideoRowLockedBeforeRead()
    expect(prismaMock.video.update).toHaveBeenCalledTimes(1)
  })

  // Checked by type-check (tsc), not at runtime: the global client would run
  // the lock in autocommit, releasing it as soon as it is taken.
  it('accepts a transaction client but not the global client', () => {
    expectTypeOf<Prisma.TransactionClient>().toExtend<CallerTransactionOption>()
    expectTypeOf(prisma).not.toExtend<CallerTransactionOption>()
  })

  it('enqueues a video-only Algolia sync by default', async () => {
    await updateVideoAvailableLanguages('video-id')

    expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'video-id',
      {
        syncVideoRecord: true,
        syncAllVariants: false,
        syncPublishedFlag: false,
        dirtyVariantIds: [],
        deletedVariantIds: []
      },
      expect.anything()
    )
  })

  it('does not enqueue an Algolia sync when skipAlgolia is set', async () => {
    await updateVideoAvailableLanguages('video-id', { skipAlgolia: true })

    expect(mockedEnqueueVideoAlgoliaSync).not.toHaveBeenCalled()
  })
})

describe('addLanguageToVideo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.$executeRaw.mockResolvedValue(1)
  })

  it('issues a single atomic conditional UPDATE instead of a read-then-write', async () => {
    await addLanguageToVideo('video-id', 'lang-1')

    // Regression guard for the lost-update race: two concurrent published
    // uploads for the same video must not read the same availableLanguages
    // snapshot and clobber each other's language. There must be no
    // separate read before the write.
    expect(prismaMock.video.findUnique).not.toHaveBeenCalled()
    expect(prismaMock.video.update).not.toHaveBeenCalled()
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1)

    const [sqlParts, ...values] = prismaMock.$executeRaw.mock.calls[0] as [
      readonly string[],
      ...unknown[]
    ]
    const sql = sqlParts.join(' ')
    expect(sql).toContain('array_append')
    expect(sql).toContain('ANY')
    expect(values).toEqual(['lang-1', 'video-id', 'lang-1'])
  })

  it('does not clobber a language added by a concurrent call for the same video', async () => {
    // Each call is an independent atomic statement handled entirely by
    // Postgres — there is no shared client-side array read between the two
    // calls that a "last write wins" bug could stomp on.
    await Promise.all([
      addLanguageToVideo('video-id', 'lang-en'),
      addLanguageToVideo('video-id', 'lang-fr')
    ])

    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(2)
    const calledLanguages = prismaMock.$executeRaw.mock.calls.map(
      (call) => (call as [readonly string[], ...unknown[]])[1]
    )
    expect(calledLanguages.sort()).toEqual(['lang-en', 'lang-fr'])
  })
})

describe('removeLanguageFromVideoIfUnused', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) =>
        await callback(prismaMock)
    )
    prismaMock.video.update.mockResolvedValue({} as Video)
    prismaMock.$queryRaw.mockResolvedValue([{ id: 'video-id' }])
  })

  it('locks the Video row before reading the array it filters', async () => {
    prismaMock.video.findUnique.mockResolvedValue({
      availableLanguages: ['529', '19372']
    } as unknown as Video)
    prismaMock.videoVariant.count.mockResolvedValue(0)

    await removeLanguageFromVideoIfUnused('video-id', '19372')

    expect(expectVideoRowLockedBeforeRead()).toEqual(['video-id'])
  })

  // Only `languageId` is checked against published Variants: 529 and 21028
  // stay although no Variant query asks about them, which is what keeps a
  // language syncParentLanguage set on a parent alive through this removal.
  it('removes the language when the video has no published Variant of its own in it', async () => {
    prismaMock.video.findUnique.mockResolvedValue({
      availableLanguages: ['529', '19372', '21028']
    } as unknown as Video)
    prismaMock.videoVariant.count.mockResolvedValue(0)

    await removeLanguageFromVideoIfUnused('video-id', '19372')

    expect(prismaMock.videoVariant.count).toHaveBeenCalledWith({
      where: { videoId: 'video-id', languageId: '19372', published: true }
    })
    expect(prismaMock.video.update).toHaveBeenCalledWith({
      where: { id: 'video-id' },
      data: { availableLanguages: { set: ['529', '21028'] } }
    })
  })

  it('keeps the language when the video has a published Variant of its own in it', async () => {
    // A dubbed feature film is playable in a language without any segment in
    // it, so it must keep listing that language.
    prismaMock.video.findUnique.mockResolvedValue({
      availableLanguages: ['529', '19372']
    } as unknown as Video)
    prismaMock.videoVariant.count.mockResolvedValue(1)

    await removeLanguageFromVideoIfUnused('video-id', '19372')

    expect(prismaMock.video.update).not.toHaveBeenCalled()
  })

  it('does nothing when the video does not exist', async () => {
    prismaMock.video.findUnique.mockResolvedValue(null)

    await removeLanguageFromVideoIfUnused('video-id', '19372')

    expect(prismaMock.videoVariant.count).not.toHaveBeenCalled()
    expect(prismaMock.video.update).not.toHaveBeenCalled()
  })
})

describe('findContainerParentIds', () => {
  it('queries collection/series/featureFilm videos that list the child', async () => {
    mockContainerParentQuery(containerParents)

    const parentIds = await findContainerParentIds('child-id')

    expect(prismaMock.video.findMany).toHaveBeenCalledWith({
      where: {
        children: { some: { id: 'child-id' } },
        label: { in: ['collection', 'series', 'featureFilm'] }
      },
      select: { id: true }
    })
    expect(parentIds).toEqual(['parent-1', 'parent-2'])
  })
})

describe('updateParentCollectionLanguages', () => {
  it('enqueues an Algolia sync for every parent found', async () => {
    mockContainerParentQuery(containerParents)

    await updateParentCollectionLanguages('child-id')

    expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'parent-1',
      {
        syncVideoRecord: true,
        syncAllVariants: false,
        syncPublishedFlag: false,
        dirtyVariantIds: [],
        deletedVariantIds: []
      },
      expect.anything()
    )
    expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'parent-2',
      {
        syncVideoRecord: true,
        syncAllVariants: false,
        syncPublishedFlag: false,
        dirtyVariantIds: [],
        deletedVariantIds: []
      },
      expect.anything()
    )
  })
})

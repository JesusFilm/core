import { vi } from 'vitest'

import { Prisma, Video } from '@core/prisma/media/client'

import { prismaMock } from '../../../../test/prismaMock'
import { videoCacheReset } from '../../../lib/videoCacheReset'
import { enqueueVideoAlgoliaSync } from '../../../workers/videoAlgoliaSync'
import { logger } from '../../logger'

import {
  addLanguageToVideo,
  calculateAvailableLanguages,
  calculateAvailableLanguagesForVideos,
  findContainerParentIds,
  removeLanguageFromVideoIfUnused,
  sameLanguageSet,
  updateParentCollectionLanguages,
  updateVideoAvailableLanguages,
  withAvailableLanguagesRecompute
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

vi.mock('../../logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }
}))

const mockedEnqueueVideoAlgoliaSync = vi.mocked(enqueueVideoAlgoliaSync)
const mockedVideoCacheReset = vi.mocked(videoCacheReset)
const mockedLoggerWarn = vi.mocked(logger.warn)

// The recompute reads and writes availableLanguages inside an interactive
// transaction so it can hold the video's row lock across both; run the
// callback against the same mock client.
function mockInteractiveTransaction(): void {
  prismaMock.$transaction.mockImplementation(
    (async (callback: any) => await callback(prismaMock)) as any
  )
}

type AvailableLanguagesVideoPayload = Prisma.VideoGetPayload<{
  select: {
    label: true
    availableLanguages: true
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

type BatchedAvailableLanguagesVideoPayload = Prisma.VideoGetPayload<{
  select: {
    id: true
    label: true
    variants: { select: { languageId: true } }
    children: { select: { availableLanguages: true } }
  }
}>

function mockBatchedAvailableLanguagesQuery(
  videos: BatchedAvailableLanguagesVideoPayload[]
): void {
  prismaMock.video.findMany.mockResolvedValueOnce(videos as unknown as Video[])
}

const containerParents: ContainerParentPayload[] = [
  { id: 'parent-1' },
  { id: 'parent-2' }
]

// A small in-memory video graph, wired up as the backing store for
// video.findUnique/findMany/update, so cascade tests can exercise the real
// multi-hop walker (not a single mocked response) across several videos at
// once. `childIds` models the container's live children relation;
// `availableLanguages` models the currently-stored value, and is mutated in
// place whenever the walker writes a video, so a later read in the same
// test sees the just-written value - exactly like calling through real
// Prisma against a real row.
interface FixtureVideo {
  variants: string[]
  childIds: string[]
  availableLanguages: string[]
}

function buildFixtureGraph(
  initial: Record<string, FixtureVideo>
): Record<string, FixtureVideo> {
  const store: Record<string, FixtureVideo> = structuredClone(initial)

  ;(prismaMock.video.findUnique as any).mockImplementation((args: any) => {
    const video = store[args.where.id]
    if (video == null) return Promise.resolve(null)

    // calculateAvailableLanguages' single query asks for variants/children
    // (to compute the new value) and availableLanguages (the stored
    // "before" value) together, in one findUnique.
    return Promise.resolve({
      label: 'series',
      availableLanguages: video.availableLanguages,
      variants: video.variants.map((languageId) => ({ languageId })),
      children: video.childIds
        .filter((childId) => store[childId] != null)
        .map((childId) => ({
          availableLanguages: store[childId].availableLanguages
        }))
    } as unknown as Video)
  })
  ;(prismaMock.video.findMany as any).mockImplementation((args: any) => {
    const childId = args.where.children.some.id
    const parentIds = Object.keys(store).filter((id) =>
      store[id].childIds.includes(childId)
    )
    return Promise.resolve(
      parentIds.map((id) => ({ id })) as unknown as Video[]
    )
  })
  ;(prismaMock.video.update as any).mockImplementation((args: any) => {
    const video = store[args.where.id]
    if (video != null) {
      video.availableLanguages = args.data.availableLanguages.set
    }
    return Promise.resolve({} as unknown as Video)
  })

  return store
}

type VideoUpdateImplementation = (
  args: Prisma.VideoUpdateArgs
) => Promise<Video>

// The video ids written by prisma.video.update, in call order. Used to
// assert both how many times a given ancestor was recomputed and that a
// level finished before the level above it started.
function updatedVideoIds(): string[] {
  return prismaMock.video.update.mock.calls.map(
    (call) => (call[0] as Prisma.VideoUpdateArgs).where.id as string
  )
}

// Makes prisma.video.update reject for the given video ids, leaving the
// fixture-graph-backed implementation in place for every other id - the
// shape of a transient database write failure part-way up a cascade.
function failUpdatesFor(videoIds: readonly string[]): void {
  const failing = new Set(videoIds)
  const storeBackedUpdate = prismaMock.video.update.getMockImplementation() as
    | VideoUpdateImplementation
    | undefined

  if (storeBackedUpdate == null) {
    throw new Error('failUpdatesFor must be called after buildFixtureGraph')
  }

  const failingUpdate: VideoUpdateImplementation = (args) => {
    if (failing.has(String(args.where.id))) {
      return Promise.reject(
        new Error(`simulated update failure for ${String(args.where.id)}`)
      )
    }
    return storeBackedUpdate(args)
  }

  prismaMock.video.update.mockImplementation(
    failingUpdate as unknown as Parameters<
      typeof prismaMock.video.update.mockImplementation
    >[0]
  )
}

// `await expect(...).rejects` can't hand back the error object itself, and
// these assertions need the AggregateError's `errors` array.
async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  const resolved = Symbol('resolved')
  const outcome = await promise.then(
    () => resolved,
    (error: unknown) => error
  )

  if (outcome === resolved) {
    throw new Error('expected the cascade to reject, but it resolved')
  }

  return outcome
}

describe('updateVideoAvailableLanguages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInteractiveTransaction()
    mockCalculateAvailableLanguagesQuery({
      label: 'series',
      availableLanguages: [],
      variants: [],
      children: []
    })
    // updateVideoAvailableLanguages ignores the update() result
    prismaMock.video.update.mockResolvedValue({} as unknown as Video)
    mockedVideoCacheReset.mockResolvedValue(undefined)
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
    mockInteractiveTransaction()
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
  })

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
  beforeEach(() => {
    mockInteractiveTransaction()
  })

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

describe('calculateAvailableLanguages placeholder handling', () => {
  it("does not count a container's empty placeholder Variant as its own, but still counts real Variants (including ones with a NULL hls)", async () => {
    vi.clearAllMocks()
    mockCalculateAvailableLanguagesQuery({
      label: 'series',
      availableLanguages: [],
      variants: [],
      children: []
    })

    await calculateAvailableLanguages('series-id')

    // The placeholder is the Variant with hls '' and no Mux asset. A real
    // Variant with a NULL hls must still match (an SQL NOT over NULL would
    // silently drop it), so the filter is an explicit OR.
    expect(prismaMock.video.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          variants: {
            where: {
              published: true,
              OR: [
                { hls: null },
                { hls: { not: '' } },
                { muxVideoId: { not: null } }
              ]
            },
            select: { languageId: true }
          }
        })
      })
    )
  })
})

describe('sameLanguageSet', () => {
  it('treats equal sets as the same regardless of order', () => {
    expect(sameLanguageSet(['529', '496'], ['496', '529'])).toBe(true)
  })

  it('treats different-length arrays as different', () => {
    expect(sameLanguageSet(['529'], ['529', '496'])).toBe(false)
  })

  it('treats same-length arrays with different members as different', () => {
    expect(sameLanguageSet(['529', '496'], ['529', '21754'])).toBe(false)
  })

  it('treats arrays as different when a duplicate makes their raw lengths equal but their sets differ', () => {
    expect(sameLanguageSet(['529', '496'], ['529', '529'])).toBe(false)
  })
})

describe('cascading availableLanguages upward to the root', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInteractiveTransaction()
  })

  it('updates the outermost container, not just the immediate parent, when a leaf changes', async () => {
    // leaf -> mid-level container -> outer container, three levels deep.
    // leaf's own availableLanguages has already picked up a new published
    // variant ('496') that mid/outer don't know about yet.
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      mid: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      outer: { variants: [], childIds: ['mid'], availableLanguages: ['529'] }
    })

    await updateParentCollectionLanguages('leaf')

    expect(store.mid.availableLanguages.slice().sort()).toEqual(['496', '529'])
    expect(store.outer.availableLanguages.slice().sort()).toEqual([
      '496',
      '529'
    ])
    // Every level on the path actually got recomputed and written, not
    // just the immediate parent.
    expect(prismaMock.video.update).toHaveBeenCalledTimes(2)
    expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'outer',
      expect.anything(),
      expect.anything()
    )
  })

  it('terminates instead of hanging when a container is its own ancestor', async () => {
    // leaf -> A -> B -> A: A and B form a cycle above the leaf. A and B's
    // stored values start stale so every hop recomputes to a changed value,
    // forcing the walk to keep climbing until it revisits A and the guard
    // fires.
    const store = buildFixtureGraph({
      leaf: { variants: ['529'], childIds: [], availableLanguages: ['529'] },
      A: { variants: [], childIds: ['leaf', 'B'], availableLanguages: [] },
      B: { variants: [], childIds: ['A'], availableLanguages: [] }
    })

    await expect(
      updateParentCollectionLanguages('leaf')
    ).resolves.toBeUndefined()

    expect(store.A.availableLanguages).toEqual(['529'])
    expect(store.B.availableLanguages).toEqual(['529'])
    // A, B, then A once more (it sees B's new value, finds nothing changed
    // and the walk stops at that fixpoint) - bounded, not recomputing forever.
    expect(prismaMock.video.update).toHaveBeenCalledTimes(3)
  })

  it('walks a valid hierarchy deeper than the recompute cap to its root', async () => {
    // leaf -> C30 -> C29 -> ... -> C0: nested collections, 31 levels deep.
    const chain: Record<string, FixtureVideo> = {
      leaf: { variants: ['529'], childIds: [], availableLanguages: ['529'] }
    }
    for (let level = 0; level <= 30; level++) {
      chain[`C${level}`] = {
        variants: [],
        childIds: [level === 30 ? 'leaf' : `C${level + 1}`],
        availableLanguages: []
      }
    }
    const store = buildFixtureGraph(chain)

    await updateParentCollectionLanguages('leaf')

    expect(store.C30.availableLanguages).toEqual(['529'])
    expect(store.C0.availableLanguages).toEqual(['529'])
    expect(prismaMock.video.update).toHaveBeenCalledTimes(31)
    expect(mockedLoggerWarn).not.toHaveBeenCalled()
  })

  it('stops at the recompute cap when a cycle never converges', async () => {
    // A and B contain each other and every recompute sees a brand-new
    // language, so no level is ever "unchanged" and only the cap can stop it.
    let nextLanguage = 0
    ;(prismaMock.video.findUnique as any).mockImplementation(() =>
      Promise.resolve({
        label: 'series',
        availableLanguages: [],
        variants: [{ languageId: String(nextLanguage++) }],
        children: []
      } as unknown as Video)
    )
    const parentsOf: Record<string, string[]> = {
      leaf: ['A'],
      A: ['B'],
      B: ['A']
    }
    ;(prismaMock.video.findMany as any).mockImplementation((args: any) =>
      Promise.resolve(
        (parentsOf[args.where.children.some.id] ?? []).map((id) => ({ id }))
      )
    )
    ;(prismaMock.video.update as any).mockResolvedValue({})

    await expect(
      updateParentCollectionLanguages('leaf')
    ).resolves.toBeUndefined()

    // A and B are each recomputed 25 times, then the walk gives up.
    expect(prismaMock.video.update).toHaveBeenCalledTimes(50)
    expect(mockedLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({ childVideoId: 'leaf', videoId: 'A' }),
      expect.stringContaining('hit the recompute cap')
    )
  })

  it('settles a skewed ancestor reachable at two depths instead of leaving it stale', async () => {
    // root lists leaf directly AND via mid (root > {leaf, mid}, mid > {leaf}).
    // leaf just lost its only language. root is reached at depth 1 (via leaf)
    // before mid has settled, so it must be recomputed again once mid changes.
    const store = buildFixtureGraph({
      leaf: { variants: [], childIds: [], availableLanguages: [] },
      mid: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      root: {
        variants: [],
        childIds: ['leaf', 'mid'],
        availableLanguages: ['529']
      }
    })

    await updateParentCollectionLanguages('leaf')

    expect(store.mid.availableLanguages).toEqual([])
    expect(store.root.availableLanguages).toEqual([])
  })

  it('stops walking upward once a level recomputes to the same value it already had', async () => {
    // mid is already correct for leaf's current state, so recomputing it
    // changes nothing - outer must never even be queried.
    buildFixtureGraph({
      leaf: { variants: ['529'], childIds: [], availableLanguages: ['529'] },
      mid: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      outer: { variants: [], childIds: ['mid'], availableLanguages: ['529'] }
    })

    await updateParentCollectionLanguages('leaf')

    // One findMany for leaf's own parents; mid's parents are never looked up.
    expect(prismaMock.video.findMany).toHaveBeenCalledTimes(1)
    // mid is still recomputed and written once (we don't know it's
    // unaffected until after computing it) but outer never is.
    expect(prismaMock.video.update).toHaveBeenCalledTimes(1)
    expect(mockedEnqueueVideoAlgoliaSync).not.toHaveBeenCalledWith(
      'outer',
      expect.anything(),
      expect.anything()
    )
  })

  it('walks two independent parent branches to completion, each to its own further ancestor', async () => {
    // leaf has two direct parents, A and B, each with its own further
    // ancestor beyond it (A -> A_parent, B -> B_parent). Both branches must
    // be walked all the way to their respective root independently of one
    // another.
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      A_parent: {
        variants: [],
        childIds: ['A'],
        availableLanguages: ['529']
      },
      B: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      B_parent: {
        variants: [],
        childIds: ['B'],
        availableLanguages: ['529']
      }
    })

    await updateParentCollectionLanguages('leaf')

    expect(store.A.availableLanguages.slice().sort()).toEqual(['496', '529'])
    expect(store.A_parent.availableLanguages.slice().sort()).toEqual([
      '496',
      '529'
    ])
    expect(store.B.availableLanguages.slice().sort()).toEqual(['496', '529'])
    expect(store.B_parent.availableLanguages.slice().sort()).toEqual([
      '496',
      '529'
    ])
    // A, A_parent, B, B_parent - every level on both branches got written.
    expect(prismaMock.video.update).toHaveBeenCalledTimes(4)
  })

  it('finishes the sibling branches but still rejects when one ancestor write fails', async () => {
    // Two sibling parents of leaf, A and B. A's update fails. B's branch
    // must still run to completion rather than being aborted by A's error -
    // but the failure must not be swallowed: leaving A (and everything above
    // it) silently stale with nothing surfacing to the caller is the bug.
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      B: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] }
    })

    failUpdatesFor(['A'])

    const error = await captureRejection(
      updateParentCollectionLanguages('leaf')
    )

    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors).toHaveLength(1)
    expect((error as AggregateError).message).toContain('A')

    // A was never actually written, since its update rejected.
    expect(store.A.availableLanguages).toEqual(['529'])
    // B's sibling branch still ran to completion, unaffected by A's failure.
    expect(store.B.availableLanguages.slice().sort()).toEqual(['496', '529'])
  })

  it('rejects rather than leaving the ancestors above a failed write silently stale', async () => {
    // leaf -> A -> outer, a single chain. A's write fails, so outer can
    // never be brought up to date on this pass. Before, that was logged and
    // swallowed and the caller was told the cascade succeeded; now the
    // caller gets an error it can retry or roll back on.
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      outer: { variants: [], childIds: ['A'], availableLanguages: ['529'] }
    })

    failUpdatesFor(['A'])

    await expect(updateParentCollectionLanguages('leaf')).rejects.toThrow(
      AggregateError
    )

    expect(store.A.availableLanguages).toEqual(['529'])
    // outer is not written from A's known-stale value - the walk does not
    // continue past a level that failed to recompute.
    expect(store.outer.availableLanguages).toEqual(['529'])
  })

  it('records a failed parent lookup and still completes the sibling branches', async () => {
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      B: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      outerB: { variants: [], childIds: ['B'], availableLanguages: ['529'] }
    })
    const lookup = prismaMock.video.findMany.getMockImplementation() as (
      args: unknown
    ) => Promise<Video[]>
    // Looking up A's parents fails; B's lookup still works.
    prismaMock.video.findMany.mockImplementation(((args: {
      where?: { children?: { some?: { id?: string } } }
    }) =>
      args.where?.children?.some?.id === 'A'
        ? Promise.reject(new Error('lookup failed'))
        : lookup(args)) as never)

    const error = await captureRejection(
      updateParentCollectionLanguages('leaf')
    )

    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors).toHaveLength(1)
    expect(store.outerB.availableLanguages.slice().sort()).toEqual([
      '496',
      '529'
    ])
  })

  it('reports every failed ancestor, not just the first', async () => {
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      B: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      C: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] }
    })

    failUpdatesFor(['A', 'B'])

    const error = await captureRejection(
      updateParentCollectionLanguages('leaf')
    )

    expect((error as AggregateError).errors).toHaveLength(2)
    // The one healthy sibling still completed.
    expect(store.C.availableLanguages.slice().sort()).toEqual(['496', '529'])
  })

  it('recomputes a shared grandparent once in total, not once per diamond branch', async () => {
    // leaf's two direct parents, A and B, both list a shared grandparent C
    // as their own parent. A and B are one level, so C is collected once for
    // the level above them and recomputed a single time - after both A and B
    // have settled. A depth-first walk recomputes C once per incoming path,
    // which is wasted work and a hazard if the two recomputes interleave.
    const store = buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      B: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      C: {
        variants: [],
        childIds: ['A', 'B'],
        availableLanguages: ['529']
      }
    })

    await expect(
      updateParentCollectionLanguages('leaf')
    ).resolves.toBeUndefined()

    expect(store.C.availableLanguages.slice().sort()).toEqual(['496', '529'])

    // C is recomputed exactly once, however many branches reach it.
    expect(updatedVideoIds().filter((id) => id === 'C')).toEqual(['C'])

    // ...and only after both A and B, its two children, had settled.
    const writeOrder = updatedVideoIds()
    expect(writeOrder.indexOf('C')).toBeGreaterThan(writeOrder.indexOf('A'))
    expect(writeOrder.indexOf('C')).toBeGreaterThan(writeOrder.indexOf('B'))
  })

  it('finishes every ancestor at one depth before recomputing the depth above it', async () => {
    // Two branches of unequal shape off leaf: A -> A_parent and B -> C.
    // Level-batching means both depth-1 ancestors (A, B) are written before
    // either depth-2 ancestor (A_parent, C).
    buildFixtureGraph({
      leaf: {
        variants: ['529', '496'],
        childIds: [],
        availableLanguages: ['529', '496']
      },
      A: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      B: { variants: [], childIds: ['leaf'], availableLanguages: ['529'] },
      A_parent: { variants: [], childIds: ['A'], availableLanguages: ['529'] },
      C: { variants: [], childIds: ['B'], availableLanguages: ['529'] }
    })

    await updateParentCollectionLanguages('leaf')

    const writeOrder = updatedVideoIds()
    expect(writeOrder.slice(0, 2).slice().sort()).toEqual(['A', 'B'])
    expect(writeOrder.slice(2).slice().sort()).toEqual(['A_parent', 'C'])
  })
})

describe('calculateAvailableLanguages via a container with overlapping-language children', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInteractiveTransaction()
  })

  it('drops a language when the child that uniquely provided it is removed', async () => {
    const store = buildFixtureGraph({
      container: {
        variants: [],
        childIds: ['childA', 'childB'],
        availableLanguages: ['496', '529']
      },
      childA: { variants: [], childIds: [], availableLanguages: ['529'] },
      childB: { variants: [], childIds: [], availableLanguages: ['496', '529'] }
    })

    // childB, the only source of '496', is removed from the container.
    store.container.childIds = ['childA']

    const result = await updateVideoAvailableLanguages('container')

    expect(result.after).toEqual(['529'])
  })

  it('keeps a language still provided by the sibling that remains', async () => {
    const store = buildFixtureGraph({
      container: {
        variants: [],
        childIds: ['childA', 'childB'],
        availableLanguages: ['496', '529']
      },
      childA: { variants: [], childIds: [], availableLanguages: ['529'] },
      childB: { variants: [], childIds: [], availableLanguages: ['496', '529'] }
    })

    // childA, redundant for '529', is removed - childB still provides both.
    store.container.childIds = ['childB']

    const result = await updateVideoAvailableLanguages('container')

    expect(result.after.slice().sort()).toEqual(['496', '529'])
  })
})

describe('serializing concurrent recomputes of the same video', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInteractiveTransaction()
    mockedVideoCacheReset.mockResolvedValue(undefined)
  })

  it('locks the video row before reading it, and writes while the lock is held', async () => {
    buildFixtureGraph({
      'video-id': {
        variants: ['529'],
        childIds: [],
        availableLanguages: []
      }
    })

    await updateVideoAvailableLanguages('video-id')

    // The recompute is a read-then-set over *other* rows (the video's own
    // published variants and its children's stored values), so it can't be
    // collapsed into one self-referential atomic UPDATE the way
    // addLanguageToVideo can. Serialization comes from the row lock instead,
    // which only holds for the length of a transaction.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)

    const [sqlParts, ...values] = prismaMock.$queryRaw.mock.calls[0] as [
      readonly string[],
      ...unknown[]
    ]
    expect(sqlParts.join(' ')).toContain('FOR NO KEY UPDATE')
    expect(values).toEqual(['video-id'])

    // Lock before read: otherwise two concurrent variant writes against the
    // same parent both read the pre-write snapshot and the second write
    // clobbers the first.
    expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.video.findUnique.mock.invocationCallOrder[0]
    )
    // ...and write while it is still held.
    expect(prismaMock.video.update.mock.invocationCallOrder[0]).toBeGreaterThan(
      prismaMock.$queryRaw.mock.invocationCallOrder[0]
    )
  })
})

describe('removeLanguageFromVideoIfUnused', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInteractiveTransaction()
  })

  it('locks the video row before reading or writing it', async () => {
    prismaMock.video.findUnique.mockResolvedValue({
      availableLanguages: ['529', '496']
    } as unknown as Video)
    prismaMock.videoVariant.count.mockResolvedValue(0)

    await removeLanguageFromVideoIfUnused('video-id', '496')

    // Same column, same lost-update hazard as the cascade's own recompute: a
    // concurrent cascade write to this video must not be overwritten by this
    // function reading a pre-commit snapshot.
    const [sqlParts, ...values] = prismaMock.$queryRaw.mock.calls[0] as [
      readonly string[],
      ...unknown[]
    ]
    expect(sqlParts.join(' ')).toContain('FOR NO KEY UPDATE')
    expect(values).toEqual(['video-id'])
    expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.video.findUnique.mock.invocationCallOrder[0]
    )
    expect(prismaMock.video.update.mock.invocationCallOrder[0]).toBeGreaterThan(
      prismaMock.$queryRaw.mock.invocationCallOrder[0]
    )
    expect(prismaMock.video.update).toHaveBeenCalledWith({
      where: { id: 'video-id' },
      data: { availableLanguages: { set: ['529'] } }
    })
  })

  it('does not write when another published variant still uses the language', async () => {
    prismaMock.video.findUnique.mockResolvedValue({
      availableLanguages: ['529', '496']
    } as unknown as Video)
    prismaMock.videoVariant.count.mockResolvedValue(1)

    await removeLanguageFromVideoIfUnused('video-id', '496')

    expect(prismaMock.video.update).not.toHaveBeenCalled()
  })
})

describe('withAvailableLanguagesRecompute', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInteractiveTransaction()
    mockedVideoCacheReset.mockResolvedValue(undefined)
    buildFixtureGraph({
      'video-id': {
        variants: ['529'],
        childIds: [],
        availableLanguages: []
      }
    })
  })

  it('runs the caller write and the recompute in one transaction, then syncs', async () => {
    const write = vi.fn().mockResolvedValue('written')

    const result = await withAvailableLanguagesRecompute('video-id', write)

    expect(result.value).toBe('written')
    // The stored value was [] and the recompute produces ['529'].
    expect(result.changed).toBe(true)
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    // The write is handed the transaction client, so it rolls back with the
    // recompute rather than autocommitting ahead of it.
    expect(write).toHaveBeenCalledWith(prismaMock)
    expect(write.mock.invocationCallOrder[0]).toBeGreaterThan(
      prismaMock.$transaction.mock.invocationCallOrder[0]
    )
    // The row lock is taken before the caller's write, not after it: a
    // variant insert/delete makes Postgres take a shared lock on the video
    // row, and upgrading that to exclusive afterwards lets two concurrent
    // callers deadlock on each other.
    expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      write.mock.invocationCallOrder[0]
    )
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.video.update.mock.invocationCallOrder[0]
    )
    expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
      'video-id',
      expect.anything(),
      expect.anything()
    )
  })

  it('takes the rename lock before the video row lock', async () => {
    await withAvailableLanguagesRecompute('video-id', vi.fn())

    // Same order as videoUpdate; the reverse order deadlocks against it.
    expect(prismaMock.$executeRaw.mock.calls[0]).toContain(
      'video-rename:video-id'
    )
    expect(prismaMock.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.$queryRaw.mock.invocationCallOrder[0]
    )
  })

  it('does not fail the committed recompute when the post-commit cache reset throws', async () => {
    mockedVideoCacheReset.mockRejectedValueOnce(new Error('cache down'))

    await expect(
      withAvailableLanguagesRecompute('video-id', vi.fn())
    ).resolves.toEqual({ value: undefined, changed: true })

    expect(mockedVideoCacheReset).toHaveBeenCalledWith('video-id')
  })

  it('propagates a failed recompute and skips the post-commit sync', async () => {
    const write = vi.fn().mockResolvedValue('written')
    ;(prismaMock.video.update as any).mockImplementation(() =>
      Promise.reject(new Error('recompute failed'))
    )

    await expect(
      withAvailableLanguagesRecompute('video-id', write)
    ).rejects.toThrow('recompute failed')

    expect(write).toHaveBeenCalled()
    // Nothing committed, so nothing is published to the cache or the search
    // index for a change that never landed.
    expect(mockedEnqueueVideoAlgoliaSync).not.toHaveBeenCalled()
    expect(mockedVideoCacheReset).not.toHaveBeenCalled()
  })
})

describe('calculateAvailableLanguagesForVideos', () => {
  // Rows the single-video and batched entry points must both reduce the
  // same way: a container deriving from a child, and a leaf deriving from
  // its own published variants.
  const rows: BatchedAvailableLanguagesVideoPayload[] = [
    {
      id: 'container',
      label: 'series',
      variants: [],
      children: [{ availableLanguages: ['529', '496'] }]
    },
    {
      id: 'leaf',
      label: 'episode',
      variants: [{ languageId: '496' }, { languageId: '21754' }],
      children: []
    }
  ]

  it('resolves the whole set with a single query', async () => {
    mockBatchedAvailableLanguagesQuery(rows)

    const result = await calculateAvailableLanguagesForVideos([
      'container',
      'leaf'
    ])

    expect(prismaMock.video.findMany).toHaveBeenCalledTimes(1)
    expect(prismaMock.video.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['container', 'leaf'] } }
      })
    )
    expect(result.get('container')).toEqual(['496', '529'])
    expect(result.get('leaf')).toEqual(['496', '21754'])
  })

  it('agrees with calculateAvailableLanguages for the same row', async () => {
    // Guards the one-code-path goal: if the two entry points ever diverge,
    // the batched seed and the per-video write paths would disagree.
    mockBatchedAvailableLanguagesQuery([rows[0]])
    mockCalculateAvailableLanguagesQuery({
      label: rows[0].label,
      availableLanguages: [],
      variants: rows[0].variants,
      children: rows[0].children
    })

    const batched = await calculateAvailableLanguagesForVideos(['container'])
    const single = await calculateAvailableLanguages('container')

    expect(batched.get('container')).toEqual(single.languages)
  })

  it('queries nothing for an empty id set', async () => {
    const result = await calculateAvailableLanguagesForVideos([])

    expect(result.size).toBe(0)
    expect(prismaMock.video.findMany).not.toHaveBeenCalled()
  })
})

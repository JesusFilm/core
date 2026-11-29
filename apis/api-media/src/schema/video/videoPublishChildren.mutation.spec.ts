import { parse } from 'graphql'
import { vi } from 'vitest'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { enqueueVideoAlgoliaSync } from '../../workers/videoAlgoliaSync'
import { handleParentVariantCreation } from '../videoVariant/videoVariant'

vi.mock('../../workers/videoAlgoliaSync', () => ({
  enqueueVideoAlgoliaSync: vi.fn()
}))

vi.mock('../videoVariant/videoVariant', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../videoVariant/videoVariant')>()),
  handleParentVariantCreation: vi.fn()
}))

const mockedEnqueueVideoAlgoliaSync = vi.mocked(enqueueVideoAlgoliaSync)
const mockedHandleParentVariantCreation = vi.mocked(handleParentVariantCreation)

const authClient = getClient({
  headers: {
    authorization: 'token'
  },
  context: {
    currentRoles: ['publisher']
  }
})

describe('videoPublishChildren', () => {
  type AuthClientDocument = Parameters<typeof authClient>[0]['document']

  const VIDEO_PUBLISH_CHILDREN: AuthClientDocument = parse(/* GraphQL */ `
    mutation VideoPublishChildren(
      $id: ID!
      $mode: VideoPublishMode!
      $dryRun: Boolean!
    ) {
      videoPublishChildren(id: $id, mode: $mode, dryRun: $dryRun) {
        parentId
        publishedVideoCount
        publishedVideoIds
        publishedVariantsCount
        publishedVariantIds
        dryRun
        videosFailedValidation {
          videoId
          missingFields
          message
        }
        missingParentLanguageIds
        recoveredParentLanguageIds
      }
    }
  `) as AuthClientDocument

  beforeEach(() => {
    ;(prismaMock.video.findUnique as any).mockImplementation(
      async (args: any) => {
        if (args?.where?.id === 'parent') {
          return {
            id: 'parent',
            slug: 'parent-slug',
            label: 'collection',
            publishedAt: null,
            children: [
              { id: 'c1', published: false, availableLanguages: [] },
              { id: 'c2', published: true, availableLanguages: [] },
              { id: 'c3', published: false, availableLanguages: [] }
            ],
            variants: [],
            availableLanguages: []
          } as any
        }

        return {
          id: args?.where?.id ?? 'video',
          label: 'featureFilm',
          publishedAt: null,
          children: [],
          variants: [],
          availableLanguages: []
        } as any
      }
    )
    prismaMock.video.findMany.mockResolvedValue([
      {
        id: 'parent',
        label: 'collection',
        title: [{ value: 'Parent title' }],
        snippet: [{ value: 'Parent snippet' }],
        description: [{ value: 'Parent description' }],
        imageAlt: [{ value: 'Parent image alt' }],
        images: [{ id: 'parent-banner' }],
        variants: []
      },
      {
        id: 'c1',
        label: 'featureFilm',
        title: [{ value: 'Child title 1' }],
        snippet: [{ value: 'Child snippet 1' }],
        description: [{ value: 'Child description 1' }],
        imageAlt: [{ value: 'Child image alt 1' }],
        images: [{ id: 'c1-banner' }],
        variants: [{ id: 'c1-variant' }]
      },
      {
        id: 'c3',
        label: 'featureFilm',
        title: [{ value: 'Child title 3' }],
        snippet: [{ value: 'Child snippet 3' }],
        description: [{ value: 'Child description 3' }],
        imageAlt: [{ value: 'Child image alt 3' }],
        images: [{ id: 'c3-banner' }],
        variants: [{ id: 'c3-variant' }]
      }
    ] as any)
    prismaMock.videoVariant.findMany.mockResolvedValue([])
    prismaMock.video.update.mockResolvedValue({} as any)
    prismaMock.video.updateMany.mockResolvedValue({ count: 2 })
    prismaMock.videoVariant.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.$transaction.mockImplementation(async (callback: any) =>
      callback(prismaMock)
    )
    mockedEnqueueVideoAlgoliaSync.mockReset().mockResolvedValue(undefined)
    mockedHandleParentVariantCreation.mockReset().mockResolvedValue(undefined)
  })

  describe('childrenVideosOnly mode', () => {
    it('publishes parent and children videos without any variants', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosOnly',
          dryRun: false
        }
      })

      expect(res).toHaveProperty('data.videoPublishChildren.parentId', 'parent')
      expect(res).toHaveProperty(
        'data.videoPublishChildren.publishedVideoCount',
        3
      )
      expect(
        (res as any).data.videoPublishChildren.publishedVideoIds.sort()
      ).toEqual(['c1', 'c3', 'parent'])
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual([])
      expect(
        (res as any).data.videoPublishChildren.publishedVariantsCount
      ).toBe(0)
      expect((res as any).data.videoPublishChildren.dryRun).toBe(false)
      expect(
        (res as any).data.videoPublishChildren.videosFailedValidation
      ).toEqual([])
      expect(prismaMock.videoVariant.updateMany).not.toHaveBeenCalled()
    })

    it('returns dry run summary without writing', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosOnly',
          dryRun: true
        }
      })

      expect((res as any).data.videoPublishChildren.dryRun).toBe(true)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual([])
      expect((res as any).data.videoPublishChildren.publishedVideoCount).toBe(3)
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
    })

    it('skips already published parent and only publishes unpublished children', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findUnique.mockResolvedValue({
        id: 'parent',
        label: 'collection',
        publishedAt: new Date('2024-01-01T00:00:00.000Z'),
        children: [
          { id: 'c1', published: false },
          { id: 'c2', published: true },
          { id: 'c3', published: false }
        ]
      } as any)
      ;(prismaMock.video.findMany as any).mockImplementation(
        async (args: any) => {
          const candidateIds = args?.where?.id?.in ?? []
          return [
            {
              id: 'c1',
              label: 'featureFilm',
              title: [{ value: 'Child title 1' }],
              snippet: [{ value: 'Child snippet 1' }],
              description: [{ value: 'Child description 1' }],
              imageAlt: [{ value: 'Child image alt 1' }],
              images: [{ id: 'c1-banner' }],
              variants: [{ id: 'c1-variant' }]
            },
            {
              id: 'c3',
              label: 'featureFilm',
              title: [{ value: 'Child title 3' }],
              snippet: [{ value: 'Child snippet 3' }],
              description: [{ value: 'Child description 3' }],
              imageAlt: [{ value: 'Child image alt 3' }],
              images: [{ id: 'c3-banner' }],
              variants: [{ id: 'c3-variant' }]
            }
          ].filter((video) => candidateIds.includes(video.id))
        }
      )

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosOnly',
          dryRun: false
        }
      })

      expect((res as any).data.videoPublishChildren.publishedVideoCount).toBe(2)
      expect(
        (res as any).data.videoPublishChildren.publishedVideoIds.sort()
      ).toEqual(['c1', 'c3'])
      expect(prismaMock.video.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['c1', 'c3'] } },
        data: { published: true, publishedAt: expect.any(Date) }
      })
      expect(prismaMock.video.update).not.toHaveBeenCalled()
    })
  })

  describe('childrenVideosAndVariants mode', () => {
    it('publishes parent, children, and all their unpublished variants', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariant.findMany
        .mockResolvedValueOnce([
          { id: 'pv1', videoId: 'parent' },
          { id: 'cv1', videoId: 'c1' }
        ] as any)
        .mockResolvedValueOnce([])

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosAndVariants',
          dryRun: false
        }
      })

      expect(res).toHaveProperty('data.videoPublishChildren.parentId', 'parent')
      expect((res as any).data.videoPublishChildren.publishedVideoCount).toBe(3)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantsCount
      ).toBe(2)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds.sort()
      ).toEqual(['cv1', 'pv1'])
      expect(prismaMock.videoVariant.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['pv1', 'cv1'] } },
        data: { published: true }
      })

      // parent and c1 are both newly published this run (videoIdsToPublish),
      // so both get the published-flag batch update plus their own newly
      // published variant
      expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
        'parent',
        {
          syncVideoRecord: true,
          syncAllVariants: false,
          syncPublishedFlag: true,
          dirtyVariantIds: ['pv1'],
          deletedVariantIds: []
        },
        expect.anything()
      )
      expect(mockedEnqueueVideoAlgoliaSync).toHaveBeenCalledWith(
        'c1',
        {
          syncVideoRecord: true,
          syncAllVariants: false,
          syncPublishedFlag: true,
          dirtyVariantIds: ['cv1'],
          deletedVariantIds: []
        },
        expect.anything()
      )
    })

    it('recomputes languages one video at a time, parent last, and carries on past a failure', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariant.findMany
        .mockResolvedValueOnce([
          { id: 'pv1', videoId: 'parent' },
          { id: 'cv1', videoId: 'c1' }
        ] as any)
        .mockResolvedValueOnce([])
      let openTransactions = 0
      let maxOpenTransactions = 0
      prismaMock.$transaction.mockImplementation(async (callback: any) => {
        openTransactions++
        maxOpenTransactions = Math.max(maxOpenTransactions, openTransactions)
        try {
          return await callback(prismaMock)
        } finally {
          openTransactions--
        }
      })
      prismaMock.video.update.mockImplementation((async (args: any) => {
        if (args.where.id === 'c1') throw new Error('c1 recompute failed')
        return {}
      }) as any)

      await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosAndVariants',
          dryRun: false
        }
      })

      const recomputedVideoIds = prismaMock.video.update.mock.calls
        .map(([args]) => args)
        .filter((args) => args.data.availableLanguages != null)
        .map((args) => args.where.id)
      expect(recomputedVideoIds).toContain('c1')
      expect(recomputedVideoIds).toContain('c3')
      expect(recomputedVideoIds.at(-1)).toBe('parent')
      expect(maxOpenTransactions).toBe(1)
    })

    it('publishes draft variants on already published children', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findUnique.mockResolvedValue({
        id: 'parent',
        label: 'series',
        published: true,
        publishedAt: new Date('2024-01-01T00:00:00.000Z'),
        children: [
          { id: 'c1', published: true },
          { id: 'c2', published: true }
        ]
      } as any)
      prismaMock.video.findMany.mockResolvedValue([
        {
          id: 'parent',
          label: 'series',
          title: [{ value: 'Parent title' }],
          snippet: [{ value: 'Parent snippet' }],
          description: [{ value: 'Parent description' }],
          imageAlt: [{ value: 'Parent image alt' }],
          images: [{ id: 'parent-banner' }],
          variants: []
        }
      ] as any)
      prismaMock.videoVariant.findMany
        .mockResolvedValueOnce([
          { id: 'c1-spanish-draft', videoId: 'c1' }
        ] as any)
        .mockResolvedValueOnce([])

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosAndVariants',
          dryRun: false
        }
      })

      expect((res as any).data.videoPublishChildren.publishedVideoIds).toEqual(
        []
      )
      expect((res as any).data.videoPublishChildren.publishedVideoCount).toBe(0)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual(['c1-spanish-draft'])
      expect(
        (res as any).data.videoPublishChildren.publishedVariantsCount
      ).toBe(1)
      expect(prismaMock.videoVariant.findMany).toHaveBeenCalledWith({
        where: {
          videoId: { in: ['parent', 'c1', 'c2'] },
          published: false
        },
        select: { id: true, videoId: true }
      })
      expect(prismaMock.videoVariant.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['c1-spanish-draft'] } },
        data: { published: true }
      })
    })

    it('dry run includes draft variants on already published children', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findUnique.mockResolvedValue({
        id: 'parent',
        label: 'series',
        published: true,
        publishedAt: new Date('2024-01-01T00:00:00.000Z'),
        children: [
          { id: 'c1', published: true },
          { id: 'c2', published: true }
        ]
      } as any)
      prismaMock.video.findMany.mockResolvedValue([
        {
          id: 'parent',
          label: 'series',
          title: [{ value: 'Parent title' }],
          snippet: [{ value: 'Parent snippet' }],
          description: [{ value: 'Parent description' }],
          imageAlt: [{ value: 'Parent image alt' }],
          images: [{ id: 'parent-banner' }],
          variants: []
        }
      ] as any)
      prismaMock.videoVariant.findMany.mockResolvedValueOnce([
        { id: 'c1-spanish-draft', videoId: 'c1' }
      ] as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosAndVariants',
          dryRun: true
        }
      })

      expect((res as any).data.videoPublishChildren.dryRun).toBe(true)
      expect((res as any).data.videoPublishChildren.publishedVideoIds).toEqual(
        []
      )
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual(['c1-spanish-draft'])
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
    })

    it('returns dry run summary and performs no writes', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariant.findMany.mockResolvedValueOnce([
        { id: 'pv1', videoId: 'parent' },
        { id: 'cv1', videoId: 'c1' }
      ] as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosAndVariants',
          dryRun: true
        }
      })

      expect((res as any).data.videoPublishChildren.dryRun).toBe(true)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds.sort()
      ).toEqual(['cv1', 'pv1'])
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
    })

    it('does not require a published variant when variants are published in the same flow', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findMany.mockResolvedValue([
        {
          id: 'parent',
          label: 'collection',
          title: [{ value: 'Parent title' }],
          snippet: [{ value: 'Parent snippet' }],
          description: [{ value: 'Parent description' }],
          imageAlt: [{ value: 'Parent image alt' }],
          images: [{ id: 'parent-banner' }],
          variants: []
        },
        {
          id: 'c1',
          label: 'featureFilm',
          title: [{ value: 'Child title 1' }],
          snippet: [{ value: 'Child snippet 1' }],
          description: [{ value: 'Child description 1' }],
          imageAlt: [{ value: 'Child image alt 1' }],
          images: [{ id: 'c1-banner' }],
          variants: [{ id: 'c1-unpublished-variant' }]
        },
        {
          id: 'c3',
          label: 'featureFilm',
          title: [{ value: 'Child title 3' }],
          snippet: [{ value: 'Child snippet 3' }],
          description: [{ value: 'Child description 3' }],
          imageAlt: [{ value: 'Child image alt 3' }],
          images: [{ id: 'c3-banner' }],
          variants: [{ id: 'c3-variant' }]
        }
      ] as any)
      prismaMock.videoVariant.findMany
        .mockResolvedValueOnce([
          { id: 'pv1', videoId: 'parent' },
          { id: 'c1-unpublished-variant', videoId: 'c1' }
        ] as any)
        .mockResolvedValueOnce([])

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosAndVariants',
          dryRun: false
        }
      })

      expect(
        (res as any).data.videoPublishChildren.videosFailedValidation
      ).toEqual([])
      expect(
        (res as any).data.videoPublishChildren.publishedVideoIds.sort()
      ).toEqual(['c1', 'c3', 'parent'])
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds.sort()
      ).toEqual(['c1-unpublished-variant', 'pv1'])
    })
  })

  it('excludes variants on unpublished children that fail validation', async () => {
    prismaMock.userMediaRole.findUnique.mockResolvedValue({
      id: 'userId',
      userId: 'userId',
      roles: ['publisher'],
      createdAt: new Date(),
      updatedAt: new Date()
    })
    prismaMock.video.findUnique.mockResolvedValue({
      id: 'parent',
      label: 'series',
      published: true,
      publishedAt: new Date('2024-01-01T00:00:00.000Z'),
      children: [
        { id: 'valid-child', published: false },
        { id: 'invalid-child', published: false },
        { id: 'published-child', published: true }
      ]
    } as any)
    prismaMock.video.findMany.mockResolvedValue([
      {
        id: 'parent',
        label: 'series',
        title: [{ value: 'Parent title' }],
        snippet: [{ value: 'Parent snippet' }],
        description: [{ value: 'Parent description' }],
        imageAlt: [{ value: 'Parent image alt' }],
        images: [{ id: 'parent-banner' }],
        variants: []
      },
      {
        id: 'valid-child',
        label: 'featureFilm',
        title: [{ value: 'Valid child title' }],
        snippet: [{ value: 'Valid child snippet' }],
        description: [{ value: 'Valid child description' }],
        imageAlt: [{ value: 'Valid child image alt' }],
        images: [{ id: 'valid-child-banner' }],
        variants: [{ id: 'valid-child-draft-variant' }]
      },
      {
        id: 'invalid-child',
        label: 'featureFilm',
        title: [{ value: 'Invalid child title' }],
        snippet: [],
        description: [{ value: 'Invalid child description' }],
        imageAlt: [{ value: 'Invalid child image alt' }],
        images: [{ id: 'invalid-child-banner' }],
        variants: [{ id: 'invalid-child-draft-variant' }]
      }
    ] as any)
    prismaMock.videoVariant.findMany.mockResolvedValueOnce([
      { id: 'valid-child-draft-variant', videoId: 'valid-child' },
      { id: 'published-child-draft-variant', videoId: 'published-child' }
    ] as any)

    const res = await authClient({
      document: VIDEO_PUBLISH_CHILDREN,
      variables: {
        id: 'parent',
        mode: 'childrenVideosAndVariants',
        dryRun: true
      }
    })

    expect(
      (res as any).data.videoPublishChildren.videosFailedValidation
    ).toEqual([
      {
        videoId: 'invalid-child',
        missingFields: ['Short Description'],
        message: 'invalid-child not published, missing: Short Description'
      }
    ])
    expect((res as any).data.videoPublishChildren.publishedVideoIds).toEqual([
      'valid-child'
    ])
    expect(
      (res as any).data.videoPublishChildren.publishedVariantIds.sort()
    ).toEqual(['published-child-draft-variant', 'valid-child-draft-variant'])
    expect(prismaMock.videoVariant.findMany).toHaveBeenCalledWith({
      where: {
        videoId: { in: ['parent', 'valid-child', 'published-child'] },
        published: false
      },
      select: { id: true, videoId: true }
    })
  })

  describe('variantsOnly mode', () => {
    it('publishes only unpublished variants of the given video without touching children', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariant.findMany.mockResolvedValueOnce([
        { id: 'v1', videoId: 'parent' },
        { id: 'v2', videoId: 'parent' }
      ] as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'variantsOnly',
          dryRun: false
        }
      })

      expect(res).toHaveProperty('data.videoPublishChildren.parentId', 'parent')
      expect((res as any).data.videoPublishChildren.publishedVideoIds).toEqual(
        []
      )
      expect((res as any).data.videoPublishChildren.publishedVideoCount).toBe(0)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantsCount
      ).toBe(2)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds.sort()
      ).toEqual(['v1', 'v2'])
      expect(prismaMock.videoVariant.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['v1', 'v2'] } },
        data: { published: true }
      })
      expect(prismaMock.video.updateMany).not.toHaveBeenCalled()
    })

    it('returns dry run summary without writing', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.videoVariant.findMany.mockResolvedValueOnce([
        { id: 'v1', videoId: 'parent' }
      ] as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'variantsOnly',
          dryRun: true
        }
      })

      expect((res as any).data.videoPublishChildren.dryRun).toBe(true)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual(['v1'])
      expect((res as any).data.videoPublishChildren.publishedVideoIds).toEqual(
        []
      )
      expect(prismaMock.videoVariant.updateMany).not.toHaveBeenCalled()
    })
  })

  describe('parentVariantsOnly mode', () => {
    function mockParentAndChildren(): void {
      prismaMock.video.findUnique.mockResolvedValueOnce({
        id: 'parent',
        label: 'series',
        variants: [{ languageId: 'en' }],
        children: [
          { id: 'c1', variants: [{ languageId: 'en' }] },
          { id: 'c2', variants: [{ languageId: 'es' }] }
        ]
      } as any)
    }

    // Backs the real (unmocked) createEmptyParentVariant helper so apply
    // tests exercise the actual scoped-write path instead of the
    // multi-parent-walking handleParentVariantCreation mock.
    function mockCreateEmptyParentVariantPrisma(): void {
      ;(prismaMock.videoVariant.findFirst as any).mockImplementation(
        async (args: any) => {
          if (args?.where?.videoId != null) return null
          return { slug: `lang/${args?.where?.languageId}` }
        }
      )
      ;(prismaMock.videoVariant.create as any).mockResolvedValue({
        id: 'created-variant'
      })
    }

    it('dry run reports missing language IDs without writing', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      mockParentAndChildren()

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'parentVariantsOnly',
          dryRun: true
        }
      })

      expect((res as any).data.videoPublishChildren.dryRun).toBe(true)
      expect(
        (res as any).data.videoPublishChildren.missingParentLanguageIds
      ).toEqual(['es'])
      expect((res as any).data.videoPublishChildren.publishedVideoIds).toEqual(
        []
      )
      expect((res as any).data.videoPublishChildren.publishedVideoCount).toBe(0)
      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual([])
      expect(
        (res as any).data.videoPublishChildren.publishedVariantsCount
      ).toBe(0)
      expect(mockedHandleParentVariantCreation).not.toHaveBeenCalled()
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
      expect(prismaMock.video.updateMany).not.toHaveBeenCalled()
      expect(prismaMock.videoVariant.updateMany).not.toHaveBeenCalled()
    })

    it('reports no missing languages for a feature film parent', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      // JESUS is playable itself; a segment-only language must not get a
      // placeholder film Variant.
      prismaMock.video.findUnique.mockResolvedValueOnce({
        id: '1_jf-0-0',
        label: 'featureFilm',
        variants: [{ languageId: '529' }],
        children: [{ id: '1_jf6101-0-0', variants: [{ languageId: '19372' }] }]
      } as any)
      mockCreateEmptyParentVariantPrisma()

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: '1_jf-0-0',
          mode: 'parentVariantsOnly',
          dryRun: false
        }
      })

      expect(
        (res as any).data.videoPublishChildren.missingParentLanguageIds
      ).toEqual([])
      expect(prismaMock.videoVariant.create).not.toHaveBeenCalled()
    })

    it('only considers direct published children and their published variants', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      mockParentAndChildren()

      await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'parentVariantsOnly',
          dryRun: true
        }
      })

      expect(prismaMock.video.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'parent' },
          select: expect.objectContaining({
            children: expect.objectContaining({
              where: { published: true },
              select: expect.objectContaining({
                variants: expect.objectContaining({
                  where: { published: true }
                })
              })
            })
          })
        })
      )
    })

    it('apply creates only the missing parent Variant, scoped to the requested parent', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      mockParentAndChildren()
      mockCreateEmptyParentVariantPrisma()

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'parentVariantsOnly',
          dryRun: false
        }
      })

      expect((res as any).data.videoPublishChildren.dryRun).toBe(false)
      expect(
        (res as any).data.videoPublishChildren.missingParentLanguageIds
      ).toEqual(['es'])
      expect(
        (res as any).data.videoPublishChildren.recoveredParentLanguageIds
      ).toEqual(['es'])
      // handleParentVariantCreation walks every parent of the child Video —
      // the scoped recovery path must never use it.
      expect(mockedHandleParentVariantCreation).not.toHaveBeenCalled()
      expect(prismaMock.videoVariant.create).toHaveBeenCalledTimes(1)
      expect(prismaMock.videoVariant.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            videoId: 'parent',
            languageId: 'es'
          })
        })
      )
      expect(prismaMock.video.updateMany).not.toHaveBeenCalled()
      expect(prismaMock.videoVariant.updateMany).not.toHaveBeenCalled()
    })

    it('creates the Variant only for the requested parent, never a sibling parent of a shared child', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      mockParentAndChildren()
      mockCreateEmptyParentVariantPrisma()
      // c2 is also a child of a different parent — handleParentVariantCreation
      // would discover it via this query and write there too.
      prismaMock.video.findMany.mockResolvedValueOnce([
        { id: 'parent' },
        { id: 'other-parent' }
      ] as any)

      await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'parentVariantsOnly',
          dryRun: false
        }
      })

      expect(prismaMock.videoVariant.create).toHaveBeenCalledTimes(1)
      expect(prismaMock.videoVariant.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ videoId: 'parent' })
        })
      )
      expect(prismaMock.videoVariant.create).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ videoId: 'other-parent' })
        })
      )
    })

    it('reports a failed recovery separately and still creates the others', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findUnique.mockResolvedValueOnce({
        id: 'parent',
        label: 'series',
        variants: [],
        children: [
          { id: 'c1', variants: [{ languageId: 'en' }] },
          { id: 'c2', variants: [{ languageId: 'es' }] }
        ]
      } as any)
      mockCreateEmptyParentVariantPrisma()
      ;(prismaMock.videoVariant.create as any).mockImplementation(
        async (args: any) => {
          if (args?.data?.languageId === 'es') {
            throw new Error('create failed')
          }
          return { id: 'created-variant' }
        }
      )

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'parentVariantsOnly',
          dryRun: false
        }
      })

      expect(
        (res as any).data.videoPublishChildren.missingParentLanguageIds.sort()
      ).toEqual(['en', 'es'])
      expect(
        (res as any).data.videoPublishChildren.recoveredParentLanguageIds
      ).toEqual(['en'])
    })

    it('is idempotent when no parent languages are missing', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findUnique.mockResolvedValueOnce({
        id: 'parent',
        variants: [{ languageId: 'en' }, { languageId: 'es' }],
        children: [
          { id: 'c1', variants: [{ languageId: 'en' }] },
          { id: 'c2', variants: [{ languageId: 'es' }] }
        ]
      } as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'parentVariantsOnly',
          dryRun: false
        }
      })

      expect(
        (res as any).data.videoPublishChildren.missingParentLanguageIds
      ).toEqual([])
      expect(mockedHandleParentVariantCreation).not.toHaveBeenCalled()
    })
  })

  describe('validation', () => {
    it('fails when a feature film child has no published variants', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findMany.mockResolvedValue([
        {
          id: 'parent',
          label: 'collection',
          title: [{ value: 'Parent title' }],
          snippet: [{ value: 'Parent snippet' }],
          description: [{ value: 'Parent description' }],
          imageAlt: [{ value: 'Parent image alt' }],
          images: [{ id: 'parent-banner' }],
          variants: []
        },
        {
          id: 'c1',
          label: 'featureFilm',
          title: [{ value: 'Child title 1' }],
          snippet: [{ value: 'Child snippet 1' }],
          description: [{ value: 'Child description 1' }],
          imageAlt: [{ value: 'Child image alt 1' }],
          images: [{ id: 'c1-banner' }],
          variants: []
        },
        {
          id: 'c3',
          label: 'featureFilm',
          title: [{ value: 'Child title 3' }],
          snippet: [{ value: 'Child snippet 3' }],
          description: [{ value: 'Child description 3' }],
          imageAlt: [{ value: 'Child image alt 3' }],
          images: [{ id: 'c3-banner' }],
          variants: [{ id: 'c3-published-variant' }]
        }
      ] as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosOnly',
          dryRun: false
        }
      })

      const failures = (res as any).data.videoPublishChildren
        .videosFailedValidation as Array<{
        videoId: string
        missingFields: string[]
      }>
      expect(failures).toEqual(
        expect.arrayContaining([
          {
            videoId: 'c1',
            missingFields: ['Published Video Variant'],
            message: 'c1 not published, missing: Published Video Variant'
          }
        ])
      )
      expect(
        (res as any).data.videoPublishChildren.publishedVideoIds.sort()
      ).toEqual(['c3', 'parent'])
    })

    it('returns failed validation videos when required fields are missing', async () => {
      prismaMock.userMediaRole.findUnique.mockResolvedValue({
        id: 'userId',
        userId: 'userId',
        roles: ['publisher'],
        createdAt: new Date(),
        updatedAt: new Date()
      })
      prismaMock.video.findUnique.mockResolvedValue({
        id: 'parent',
        label: 'featureFilm',
        publishedAt: null,
        children: []
      } as any)
      prismaMock.video.findMany.mockResolvedValue([
        {
          id: 'parent',
          label: 'featureFilm',
          title: [],
          snippet: [],
          description: [],
          imageAlt: [],
          images: [],
          variants: []
        }
      ] as any)

      const res = await authClient({
        document: VIDEO_PUBLISH_CHILDREN,
        variables: {
          id: 'parent',
          mode: 'childrenVideosOnly',
          dryRun: false
        }
      })

      expect(
        (res as any).data.videoPublishChildren.publishedVariantIds
      ).toEqual([])
      expect(
        (res as any).data.videoPublishChildren.publishedVariantsCount
      ).toBe(0)
      expect(
        (res as any).data.videoPublishChildren.videosFailedValidation
      ).toEqual([
        {
          videoId: 'parent',
          missingFields: [
            'Title',
            'Short Description',
            'Description',
            'Image Alt Text',
            'Banner Image',
            'Published Video Variant'
          ],
          message:
            'parent not published, missing: Title, Short Description, Description, Image Alt Text, Banner Image, Published Video Variant'
        }
      ])
      expect(prismaMock.$transaction).not.toHaveBeenCalled()
    })
  })
})

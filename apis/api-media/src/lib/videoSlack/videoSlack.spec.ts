import fetch from 'node-fetch'
import { type MockedFunction, vi } from 'vitest'
import { type DeepMockProxy, mockDeep, mockReset } from 'vitest-mock-extended'

import type {
  Language,
  PrismaClient as LanguagesPrismaClient
} from '@core/prisma/languages/client'
import { prisma as languagesPrisma } from '@core/prisma/languages/client'
import type {
  PrismaClient as MediaPrismaClient,
  Video,
  VideoVariant
} from '@core/prisma/media/client'
import { prisma } from '@core/prisma/media/client'

import { logger } from '../../logger'

import {
  sendDataLangVideoSummary,
  sendProductionManagerFlagshipSummary
} from './videoSlack'
import { postDataLangVideoSlackMessages } from './videoSlackRenderer'
import type { ReportRow } from './videoSlackReport'

type LanguageRow = Language & { name: Array<{ value: string }> }
type VideoRow = Video & {
  title: Array<{ value: string }>
  _count: { variants: number }
  children: Array<{ id: string; label: string }>
}
type VideoVariantRow = VideoVariant & { video: VideoRow | null }

const testDate = new Date('2026-01-01T00:00:00.000Z')

function languageRow(overrides: Partial<LanguageRow>): LanguageRow {
  return {
    id: '529',
    createdAt: testDate,
    updatedAt: testDate,
    bcp47: null,
    iso3: null,
    hasVideos: true,
    slug: null,
    name: [],
    ...overrides
  }
}

function videoRow(overrides: Partial<VideoRow>): VideoRow {
  return {
    id: 'video',
    label: 'shortFilm',
    primaryLanguageId: '529',
    published: true,
    slug: null,
    noIndex: null,
    childIds: [],
    locked: false,
    availableLanguages: [],
    originId: null,
    restrictDownloadPlatforms: [],
    restrictViewPlatforms: [],
    biblicallyAccuratePortrayal: null,
    gospelEndSeconds: null,
    gospelPresentation: null,
    gospelStartSeconds: null,
    opportunityToRespond: null,
    opportunityToRespondEndSeconds: null,
    personOfJesusDisplayed: null,
    validationComments: null,
    restrictTranslations: false,
    publishedAt: null,
    createdAt: testDate,
    updatedAt: testDate,
    title: [],
    _count: { variants: 1 },
    children: [],
    ...overrides
  }
}

function videoVariantRow(overrides: Partial<VideoVariantRow>): VideoVariantRow {
  return {
    id: 'variant',
    hls: null,
    dash: null,
    share: null,
    downloadable: true,
    duration: null,
    lengthInMilliseconds: null,
    languageId: '529',
    masterUrl: null,
    masterWidth: null,
    masterHeight: null,
    published: true,
    version: 1,
    edition: 'base',
    slug: 'variant-slug',
    videoId: 'video',
    assetId: null,
    muxVideoId: null,
    brightcoveId: null,
    createdAt: testDate,
    updatedAt: testDate,
    video: null,
    ...overrides
  }
}

vi.mock('node-fetch')
vi.mock('@core/prisma/languages/client', () => {
  return { prisma: mockDeep<LanguagesPrismaClient>() }
})
vi.mock('@core/prisma/media/client', () => {
  return { prisma: mockDeep<MediaPrismaClient>() }
})
vi.mock('../../logger', () => ({
  logger: {
    warn: vi.fn(),
    info: vi.fn(),
    child: vi.fn()
  }
}))

describe('videoSlack', () => {
  const mockFetch = fetch as MockedFunction<typeof fetch>
  const mockLanguagesPrisma =
    languagesPrisma as DeepMockProxy<LanguagesPrismaClient>
  const mockMediaPrisma = prisma as DeepMockProxy<MediaPrismaClient>
  const mockLoggerWarn = vi.mocked(logger.warn)
  const mockLoggerInfo = vi.mocked(logger.info)
  const mockLoggerChild = vi.mocked(logger.child)
  const originalEnv = process.env

  function reportRow(overrides: Partial<ReportRow>): ReportRow {
    return {
      version: 1,
      production: 'Production',
      mediaComponentId: 'media-id',
      languageId: '529',
      languageName: 'English',
      changeType: 'New',
      changeDate: new Date('2026-01-01T00:00:00.000Z'),
      total: 1,
      packageSize: 1,
      ...overrides
    }
  }

  beforeEach(() => {
    mockReset(mockLanguagesPrisma)
    mockReset(mockMediaPrisma)
    vi.clearAllMocks()
    mockLoggerChild.mockReturnValue(logger as any)
    process.env = {
      ...originalEnv,
      SLACK_VIDEO_ADMIN_BOT_TOKEN: 'test-token',
      SLACK_DATA_LANGS_CHANNEL_ID: 'test-channel',
      SLACK_PRODUCTION_MANAGERS_CHANNEL_ID: 'production-manager-channel',
      WATCH_URL: 'https://www.jesusfilm.org/watch'
    }
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ ok: true, ts: '1111.1111' })
    } as any)
    mockMediaPrisma.video.findMany.mockResolvedValue([])
    mockMediaPrisma.videoVariant.findMany.mockResolvedValue([])
    mockLanguagesPrisma.language.findMany.mockResolvedValue([
      languageRow({
        id: '529',
        name: [{ value: 'English' }]
      })
    ])
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('should post a production-style daily report to Slack', async () => {
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: 'created-video',
        languageId: '529',
        createdAt: new Date('2026-04-02T00:00:00.000Z'),
        video: videoRow({
          id: 'created-video',
          slug: 'created-slug',
          createdAt: new Date('2026-04-01T00:00:00.000Z'),
          title: [{ value: 'Created Production' }]
        })
      }),
      videoVariantRow({
        videoId: 'updated-video',
        languageId: '529',
        createdAt: new Date('2026-04-04T00:00:00.000Z'),
        video: videoRow({
          id: 'updated-video',
          slug: 'updated-slug',
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
          title: [{ value: 'Updated Production' }]
        })
      })
    ])

    await sendDataLangVideoSummary(new Date('2026-04-07T00:00:00.000Z'))

    expect(mockFetch).toHaveBeenCalledWith(
      'https://slack.com/api/chat.postMessage',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json; charset=utf-8'
        })
      })
    )

    const [, options] = mockFetch.mock.calls[0]
    const body = JSON.parse(options?.body as string)

    expect(body).toMatchObject({
      channel: 'test-channel'
    })
    expect(body.text).toContain('Data-Language Daily Video Report')
    expect(body.text).toContain('2 videos updated')

    const blocksText = JSON.stringify(body.blocks)
    expect(blocksText).toContain('Report date')
    expect(blocksText).toContain('April 6th, 2026')
    expect(blocksText).toContain('Media Component ID')
    expect(blocksText).toContain('created-video')
    expect(blocksText).toContain('updated-video')
    expect(blocksText).toContain('Updates (new audio language)')
    expect(blocksText).toContain('English')
  })

  it('should post a single message regardless of date range spanning months', async () => {
    await postDataLangVideoSlackMessages({
      rows: [
        reportRow({
          mediaComponentId: 'january-video',
          changeDate: new Date('2026-01-15T00:00:00.000Z')
        }),
        reportRow({
          mediaComponentId: 'february-video',
          changeDate: new Date('2026-02-15T00:00:00.000Z')
        })
      ],
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-02-28T00:00:00.000Z'),
      childLogger: logger
    })

    expect(mockFetch).toHaveBeenCalledTimes(1)

    const body = JSON.parse(mockFetch.mock.calls[0][1]?.body as string)
    expect(body.thread_ts).toBeUndefined()
    expect(body.text).toContain('Data-Language Daily Video Report')
    expect(body.text).toContain('2 videos updated')
    const blocksText = JSON.stringify(body.blocks)
    expect(blocksText).toContain('Window')
    expect(blocksText).toContain('January 1st, 2026 → February 28th, 2026')
    expect(blocksText).toContain('january-video')
    expect(blocksText).toContain('february-video')
  })

  it('should split a large report at Slack table row limits without thread replies', async () => {
    await postDataLangVideoSlackMessages({
      rows: Array.from({ length: 120 }, (_, index) =>
        reportRow({
          production: `Production ${index} with a deliberately long title`,
          mediaComponentId: `video-${index}`,
          changeDate: new Date('2026-11-15T00:00:00.000Z')
        })
      ),
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-30T00:00:00.000Z'),
      childLogger: logger
    })

    expect(mockFetch.mock.calls.length).toBeGreaterThan(1)

    const bodies = mockFetch.mock.calls.map(([, options]) =>
      JSON.parse(options?.body as string)
    )

    expect(bodies[0].text).toContain('Data-Language Daily Video Report part 1')
    expect(bodies[1].text).toContain('Data-Language Daily Video Report part 2')
    const firstTable = bodies[0].blocks.find(
      (block: { type?: string }) => block.type === 'table'
    )
    const secondTable = bodies[1].blocks.find(
      (block: { type?: string }) => block.type === 'table'
    )
    expect(firstTable.rows).toHaveLength(100)
    expect(secondTable.rows).toHaveLength(22)
    expect(bodies.every((body) => body.thread_ts == null)).toBe(true)
  })

  it('should group feature film + segments into a single row and flag incomplete packages', async () => {
    const jfParentVideo = videoRow({
      id: 'jf-parent',
      label: 'featureFilm',
      slug: 'jesus-film',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      title: [{ value: 'JESUS' }]
    })
    const jfSegment1Video = videoRow({
      id: 'jf-segment-1',
      label: 'segment',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      title: [{ value: 'JESUS Segment 1' }]
    })
    const jfSegment3Video = videoRow({
      id: 'jf-segment-3',
      label: 'segment',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      title: [{ value: 'JESUS Segment 3' }]
    })

    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: 'jf-parent',
        languageId: '529',
        createdAt: new Date('2026-04-09T00:00:00.000Z'),
        video: jfParentVideo
      }),
      videoVariantRow({
        videoId: 'jf-segment-1',
        languageId: '529',
        createdAt: new Date('2026-04-09T00:00:00.000Z'),
        video: jfSegment1Video
      }),
      videoVariantRow({
        videoId: 'jf-segment-3',
        languageId: '529',
        createdAt: new Date('2026-04-09T00:00:00.000Z'),
        video: jfSegment3Video
      })
    ])
    mockMediaPrisma.video.findMany.mockResolvedValueOnce([
      videoRow({
        id: 'jf-parent',
        label: 'featureFilm',
        slug: 'jesus-film',
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
        title: [{ value: 'JESUS' }],
        children: [
          { id: 'jf-segment-1', label: 'segment' },
          { id: 'jf-segment-2', label: 'segment' },
          { id: 'jf-segment-3', label: 'segment' }
        ]
      })
    ])

    await sendDataLangVideoSummary(new Date('2026-04-10T00:00:00.000Z'))

    const [, options] = mockFetch.mock.calls[0]
    const body = JSON.parse(options?.body as string)
    const table = body.blocks.find(
      (block: { type?: string }) => block.type === 'table'
    )
    const tableText = JSON.stringify(table)
    expect(tableText).toContain('jf-parent')
    expect(tableText).not.toContain('jf-segment')
    expect(tableText).toContain('3 / 4 ⚠')
  })

  it('should only query published variants of published videos', async () => {
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([])

    await sendDataLangVideoSummary(new Date('2026-04-07T00:00:00.000Z'))

    const variantQueries = mockMediaPrisma.videoVariant.findMany.mock.calls
    expect(variantQueries.length).toBeGreaterThan(0)
    expect(variantQueries[0][0]).toMatchObject({
      where: {
        published: true,
        video: expect.objectContaining({ published: true })
      }
    })
  })

  it('should warn and skip when Slack env vars are missing', async () => {
    delete process.env.SLACK_VIDEO_ADMIN_BOT_TOKEN

    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: 'created-video',
        languageId: '529',
        createdAt: new Date('2026-04-02T00:00:00.000Z'),
        video: videoRow({
          id: 'created-video',
          slug: 'x',
          createdAt: new Date('2026-04-01T00:00:00.000Z'),
          title: [{ value: 'P' }]
        })
      })
    ])

    await sendDataLangVideoSummary(new Date('2026-04-07T00:00:00.000Z'))

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Skipping video Slack notification because SLACK_VIDEO_ADMIN_BOT_TOKEN or SLACK_DATA_LANGS_CHANNEL_ID is missing'
    )
  })

  it('should skip the data-language report when there are no rows', async () => {
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([])

    await sendDataLangVideoSummary(new Date('2026-04-07T00:00:00.000Z'))

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        variants: 0,
        renderedRows: 0
      }),
      'Data-Language Daily Video Report Slack summary skipped: no rows to render in delayed window'
    )
  })

  it('should post a delayed Production Managers flagship report to its Slack channel', async () => {
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: '1_jf-0-0',
        languageId: '529',
        version: 2,
        createdAt: new Date('2026-05-20T14:00:00.000Z'),
        updatedAt: new Date('2026-05-20T14:00:00.000Z'),
        share: 'https://legacy.example.com/ignored-share-url',
        slug: 'jesus/english',
        video: videoRow({
          id: '1_jf-0-0',
          originId: '1',
          slug: 'jesus',
          title: [{ value: 'JESUS' }]
        })
      }),
      videoVariantRow({
        videoId: 'walking-with-jesus-africa-episode-1',
        languageId: '496',
        version: 4,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-05-21T12:00:00.000Z'),
        share: 'https://legacy.example.com/ignored-wj-share-url',
        slug: 'walking-with-jesus-africa/spanish',
        video: videoRow({
          id: 'walking-with-jesus-africa-episode-1',
          label: 'episode',
          title: [{ value: 'Walking with Jesus (Africa) Episode 1' }]
        })
      })
    ])
    mockMediaPrisma.video.findMany.mockResolvedValueOnce([
      videoRow({
        id: 'walking-with-jesus-africa-id',
        label: 'series',
        originId: '1',
        slug: 'walking-with-jesus-africa',
        title: [{ value: 'Walking with Jesus (Africa)' }],
        children: [
          { id: 'walking-with-jesus-africa-episode-1', label: 'episode' }
        ]
      })
    ])
    mockLanguagesPrisma.language.findMany.mockResolvedValueOnce([
      languageRow({ id: '529', name: [{ value: 'English' }] }),
      languageRow({ id: '496', name: [{ value: 'Spanish' }] })
    ])

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockMediaPrisma.videoVariant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          published: true,
          OR: [
            {
              createdAt: {
                gte: new Date('2026-05-20T13:00:00.000Z'),
                lte: new Date('2026-05-21T13:00:00.000Z')
              }
            },
            {
              updatedAt: {
                gte: new Date('2026-05-20T13:00:00.000Z'),
                lte: new Date('2026-05-21T13:00:00.000Z')
              }
            }
          ],
          video: expect.objectContaining({
            published: true,
            OR: expect.arrayContaining([
              {
                originId: {
                  in: ['1']
                }
              },
              {
                id: {
                  in: ['MAG1', '2_ChosenWitness', '2_0-Legion']
                }
              },
              {
                parents: {
                  some: {
                    OR: expect.arrayContaining([
                      {
                        originId: {
                          in: ['1']
                        }
                      },
                      {
                        id: {
                          in: ['MAG1', '2_ChosenWitness', '2_0-Legion']
                        }
                      }
                    ])
                  }
                }
              }
            ])
          })
        })
      })
    )

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const body = JSON.parse(mockFetch.mock.calls[0][1]?.body as string)
    expect(body.channel).toBe('production-manager-channel')
    expect(body.text).toContain('Production Managers Daily Video Report')
    const blocksText = JSON.stringify(body.blocks)
    expect(blocksText).toContain('JESUS')
    expect(blocksText).toContain('Updates (new audio language)')
    expect(blocksText).toContain('Walking with Jesus (Africa)')
    expect(blocksText).toContain('Spanish')
    expect(blocksText).toContain('@david.reeves_jfp')
    expect(blocksText).toContain(
      'created or updated during the reporting window'
    )
    expect(body.blocks).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'table' })])
    )
    expect(blocksText).toContain('"text":"Watch"')
    expect(blocksText).toContain('"text":"Nexus"')
    expect(blocksText).toContain(
      'https://www.jesusfilm.org/watch/jesus.html/english.html'
    )
    expect(blocksText).toContain(
      'https://nexus.jesusfilm.org/media/videos/1_jf-0-0?languageId=529'
    )
  })

  it('should link the Production Managers watch URL to the root variant even when a child segment was updated more recently', async () => {
    const packageRootVideo = videoRow({
      id: 'jf-root',
      label: 'featureFilm',
      slug: 'jf-root',
      title: [{ value: 'JESUS Root' }]
    })
    const packageChildVideo = videoRow({
      id: 'jf-child',
      label: 'segment',
      title: [{ value: 'JESUS Segment' }]
    })

    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      // Child variant sorts first: it was updated more recently than the root's own variant.
      videoVariantRow({
        videoId: 'jf-child',
        languageId: '529',
        version: 1,
        createdAt: new Date('2026-05-20T14:00:00.000Z'),
        updatedAt: new Date('2026-05-21T10:00:00.000Z'),
        slug: 'jf-child/english',
        video: packageChildVideo
      }),
      videoVariantRow({
        videoId: 'jf-root',
        languageId: '529',
        version: 1,
        createdAt: new Date('2026-05-20T14:00:00.000Z'),
        updatedAt: new Date('2026-05-20T15:00:00.000Z'),
        slug: 'jf-root/english',
        video: packageRootVideo
      })
    ])
    mockMediaPrisma.video.findMany.mockResolvedValueOnce([
      videoRow({
        id: 'jf-root',
        label: 'featureFilm',
        slug: 'jf-root',
        title: [{ value: 'JESUS Root' }],
        children: [{ id: 'jf-child', label: 'segment' }]
      })
    ])

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const body = JSON.parse(mockFetch.mock.calls[0][1]?.body as string)
    const blocksText = JSON.stringify(body.blocks)
    expect(blocksText).toContain(
      'https://www.jesusfilm.org/watch/jf-root.html/english.html'
    )
    expect(blocksText).not.toContain(
      'https://www.jesusfilm.org/watch/jf-child.html/english.html'
    )
  })

  it('should link the Production Managers watch URL to the root slug even when the root variant was never in the report window', async () => {
    // The root's own placeholder variant (created once by parentVariantsOnly
    // publishing) is typically outside every later report window, so only
    // the child's variant is ever returned here. The Watch link must still
    // point at the root's slug, not the child's — a child slug is scoped
    // under its parent and is not independently routable.
    const packageChildVideo = videoRow({
      id: 'jf-child',
      label: 'segment',
      title: [{ value: 'JESUS Segment' }]
    })

    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: 'jf-child',
        languageId: '529',
        version: 1,
        createdAt: new Date('2026-05-20T14:00:00.000Z'),
        updatedAt: new Date('2026-05-21T10:00:00.000Z'),
        slug: 'jf-child/english',
        video: packageChildVideo
      })
    ])
    mockMediaPrisma.video.findMany.mockResolvedValueOnce([
      videoRow({
        id: 'jf-root',
        label: 'featureFilm',
        slug: 'jf-root',
        title: [{ value: 'JESUS Root' }],
        children: [{ id: 'jf-child', label: 'segment' }]
      })
    ])

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const body = JSON.parse(mockFetch.mock.calls[0][1]?.body as string)
    const blocksText = JSON.stringify(body.blocks)
    expect(blocksText).toContain(
      'https://www.jesusfilm.org/watch/jf-root.html/english.html'
    )
    expect(blocksText).not.toContain(
      'https://www.jesusfilm.org/watch/jf-child.html/english.html'
    )
  })

  it('should build the Production Managers watch URL from the variant slug when a standalone video has no slug yet', async () => {
    // Video.slug is nullable; a standalone (non-package) video's variant can
    // still carry a routable slug generated as `${video.id}/${languageSlug}`
    // (the same fallback reconcileParentVariant uses for package roots).
    // Since this row's variant always belongs to its own video, splitting it
    // is safe here — unlike the package-row case, there is no child video
    // whose slug could leak in.
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: 'standalone-no-slug',
        languageId: '529',
        version: 1,
        createdAt: new Date('2026-05-20T14:00:00.000Z'),
        updatedAt: new Date('2026-05-20T14:00:00.000Z'),
        slug: 'standalone-no-slug/english',
        video: videoRow({
          id: 'standalone-no-slug',
          slug: null,
          title: [{ value: 'Standalone No Slug' }]
        })
      })
    ])

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const body = JSON.parse(mockFetch.mock.calls[0][1]?.body as string)
    const blocksText = JSON.stringify(body.blocks)
    expect(blocksText).toContain(
      'https://www.jesusfilm.org/watch/standalone-no-slug.html/english.html'
    )
  })

  it('should split large Production Managers table reports at Slack table row limits', async () => {
    mockLanguagesPrisma.language.findMany.mockResolvedValue([])
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce(
      Array.from({ length: 120 }, (_, index) =>
        videoVariantRow({
          id: 'variant-' + index,
          videoId: '1_jf-0-0',
          languageId: String(1000 + index),
          version: index + 1,
          createdAt: new Date('2026-05-20T14:00:00.000Z'),
          updatedAt: new Date('2026-05-20T14:00:00.000Z'),
          share: 'https://legacy.example.com/ignored-' + index,
          slug: 'jesus/language-' + index,
          video: videoRow({
            id: '1_jf-0-0',
            originId: '1',
            slug: 'jesus',
            title: [{ value: 'JESUS' }]
          })
        })
      )
    )

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockFetch).toHaveBeenCalledTimes(2)
    const bodies = mockFetch.mock.calls.map(([, options]) =>
      JSON.parse(options?.body as string)
    )
    expect(bodies[0].text).toContain('part 1')
    expect(bodies[1].text).toContain('part 2')

    const firstTable = bodies[0].blocks.find(
      (block: { type?: string }) => block.type === 'table'
    )
    const secondTable = bodies[1].blocks.find(
      (block: { type?: string }) => block.type === 'table'
    )

    expect(firstTable.rows).toHaveLength(100)
    expect(secondTable.rows).toHaveLength(22)
    expect(JSON.stringify(firstTable)).toContain('"text":"Watch"')
    expect(JSON.stringify(secondTable)).toContain('"text":"Nexus"')
  })

  it('should not post the Production Managers report when there are no rows', async () => {
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([])

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.objectContaining({ renderedRows: 0, variants: 0 }),
      'Production Managers Daily Video Report Slack summary skipped: no rows to render in delayed window'
    )
  })

  it('should skip the Production Managers report when channel env is missing', async () => {
    delete process.env.SLACK_PRODUCTION_MANAGERS_CHANNEL_ID
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: '1_jf-0-0',
        createdAt: new Date('2026-05-20T14:00:00.000Z'),
        updatedAt: new Date('2026-05-20T14:00:00.000Z'),
        video: videoRow({
          id: '1_jf-0-0',
          slug: 'jesus',
          title: [{ value: 'JESUS' }]
        })
      })
    ])

    await sendProductionManagerFlagshipSummary(
      new Date('2026-05-22T13:00:00.000Z')
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      'Skipping video Slack notification because SLACK_VIDEO_ADMIN_BOT_TOKEN or SLACK_PRODUCTION_MANAGERS_CHANNEL_ID is missing'
    )
  })

  it('should warn when Slack API returns an error response', async () => {
    mockMediaPrisma.videoVariant.findMany.mockResolvedValueOnce([
      videoVariantRow({
        videoId: 'created-video',
        languageId: '529',
        createdAt: new Date('2026-04-02T00:00:00.000Z'),
        video: videoRow({
          id: 'created-video',
          slug: 'x',
          createdAt: new Date('2026-04-01T00:00:00.000Z'),
          title: [{ value: 'P' }]
        })
      })
    ])
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ ok: false, error: 'channel_not_found' })
    } as any)

    await sendDataLangVideoSummary(new Date('2026-04-07T00:00:00.000Z'))

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        error: 'channel_not_found',
        status: 200
      }),
      'Data-Language Daily Video Report Slack summary failed'
    )
  })
})

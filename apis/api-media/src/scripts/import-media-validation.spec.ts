import { readFile, writeFile } from 'fs/promises'

import { prismaMock } from '../../test/prismaMock'

import {
  applyImportPlan,
  importMediaValidation
} from './import-media-validation'
import { type VideoImportPlan } from './import-media-validation/plan'

vi.mock('fs/promises', () => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  readFile: vi.fn(),
  writeFile: vi.fn().mockResolvedValue(undefined)
}))

const CSV = [
  '"Gospel Presentation\n",Timestamp at START of Gospel Presentation,Timestamp at END of Gospel Presentation,Cru Gospel Presentation INCLUDES Opportunity to Respond,Timestamp of END of Opportunity to Respond,Cru Gospel (previously identified),Biblically Accurate Portrayal of Jesus,Person of Jesus Displayed,MCID,Comments',
  'Y,1:00:00,,Y,1:05:00,Y,,,vid_known,Made-up note',
  'N,,,N,,,,,vid_missing,'
].join('\n')

const NULL_FIELDS = {
  gospelPresentation: null,
  gospelStartSeconds: null,
  gospelEndSeconds: null,
  opportunityToRespond: null,
  opportunityToRespondEndSeconds: null,
  biblicallyAccuratePortrayal: null,
  personOfJesusDisplayed: null,
  validationComments: null
}

describe('import-media-validation', () => {
  beforeEach(() => {
    vi.mocked(readFile).mockResolvedValue(CSV)
    prismaMock.video.findMany.mockResolvedValue([
      { id: 'vid_known', ...NULL_FIELDS }
    ] as never)
    prismaMock.$transaction.mockImplementation(((updates: unknown[]) =>
      Promise.all(updates)) as never)
    prismaMock.video.updateMany.mockResolvedValue({ count: 1 })
  })

  it('only reads and writes the diff file in a dry run', async () => {
    const { summary, applyResult } = await importMediaValidation(
      'sheet.csv',
      false,
      '/tmp/diff.json'
    )

    expect(prismaMock.video.updateMany).not.toHaveBeenCalled()
    expect(applyResult).toBeUndefined()
    expect(summary).toMatchObject({
      videosToUpdate: 1,
      unknownVideoIds: ['vid_missing'],
      fieldsToFill: {
        gospelPresentation: { total: 1, yes: 1 },
        gospelStartSeconds: { total: 1 },
        opportunityToRespond: { total: 1, yes: 1 },
        opportunityToRespondEndSeconds: { total: 1 },
        validationComments: { total: 1 }
      },
      commentsToFill: { withSheetComment: 1, withCruGospelLine: 1 }
    })
    const diff = JSON.parse(vi.mocked(writeFile).mock.calls[0][1] as string)
    expect(diff.videos[0]).toMatchObject({
      videoId: 'vid_known',
      fill: {
        gospelStartSeconds: { from: null, to: '01:00:00 (3600s)' },
        validationComments: {
          from: null,
          to: 'Made-up note\nCru Gospel (previously identified): Yes'
        }
      }
    })
  })

  it('writes only while each filled field is still NULL', async () => {
    const { applyResult } = await importMediaValidation(
      'sheet.csv',
      true,
      '/tmp/diff.json'
    )

    expect(prismaMock.video.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'vid_known',
        gospelPresentation: null,
        gospelStartSeconds: null,
        opportunityToRespond: null,
        opportunityToRespondEndSeconds: null,
        validationComments: null
      },
      data: {
        gospelPresentation: true,
        gospelStartSeconds: 3600,
        opportunityToRespond: true,
        opportunityToRespondEndSeconds: 3900,
        validationComments:
          'Made-up note\nCru Gospel (previously identified): Yes'
      }
    })
    expect(applyResult).toEqual({
      updatedVideoIds: ['vid_known'],
      changedSinceReadVideoIds: []
    })
  })

  it('reports videos filled by someone else between read and write', async () => {
    prismaMock.video.updateMany.mockResolvedValue({ count: 0 })

    const { applyResult } = await importMediaValidation(
      'sheet.csv',
      true,
      '/tmp/diff.json'
    )

    expect(applyResult).toEqual({
      updatedVideoIds: [],
      changedSinceReadVideoIds: ['vid_known']
    })
  })
})

describe('applyImportPlan', () => {
  it('writes in batches and skips plans with nothing to fill', async () => {
    prismaMock.$transaction.mockImplementation(((updates: unknown[]) =>
      Promise.all(updates)) as never)
    prismaMock.video.updateMany.mockResolvedValue({ count: 1 })

    const plans: VideoImportPlan[] = [
      ...['a', 'b', 'c'].map((videoId) => ({
        videoId,
        rows: [2],
        fills: { gospelPresentation: false },
        conflicts: []
      })),
      { videoId: 'd', rows: [3], fills: {}, conflicts: [] }
    ]

    const result = await applyImportPlan(plans, 2)

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
    expect(prismaMock.video.updateMany).toHaveBeenCalledTimes(3)
    expect(result.updatedVideoIds).toEqual(['a', 'b', 'c'])
  })
})

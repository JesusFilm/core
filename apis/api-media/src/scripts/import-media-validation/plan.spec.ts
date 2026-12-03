import { type CurrentMediaValidation, planImport } from './plan'
import { type SheetVideo } from './sheet'

function current(
  id: string,
  overrides: Partial<CurrentMediaValidation> = {}
): CurrentMediaValidation {
  return {
    id,
    gospelPresentation: null,
    gospelStartSeconds: null,
    gospelEndSeconds: null,
    opportunityToRespond: null,
    opportunityToRespondEndSeconds: null,
    biblicallyAccuratePortrayal: null,
    personOfJesusDisplayed: null,
    validationComments: null,
    ...overrides
  }
}

function byId(
  ...videos: CurrentMediaValidation[]
): Map<string, CurrentMediaValidation> {
  return new Map(videos.map((video) => [video.id, video]))
}

const sheetVideo: SheetVideo = {
  videoId: 'vid_a',
  rows: [2],
  values: {
    gospelPresentation: true,
    gospelStartSeconds: 100,
    opportunityToRespond: false,
    validationComments: 'Cru Gospel (previously identified): Yes'
  }
}

describe('planImport', () => {
  it('fills every sheet value whose DB field is NULL', () => {
    const plan = planImport([sheetVideo], byId(current('vid_a')))

    expect(plan.videos).toEqual([
      {
        videoId: 'vid_a',
        rows: [2],
        fills: sheetVideo.values,
        conflicts: []
      }
    ])
    expect(plan.unknownVideos).toEqual([])
  })

  it('never overwrites a value entered in Nexus and reports differences', () => {
    const plan = planImport(
      [sheetVideo],
      byId(
        current('vid_a', {
          gospelPresentation: false,
          opportunityToRespond: false,
          validationComments: 'Checked by hand'
        })
      )
    )

    expect(plan.videos[0].fills).toEqual({ gospelStartSeconds: 100 })
    expect(plan.videos[0].conflicts).toEqual([
      { field: 'gospelPresentation', current: false, sheet: true },
      {
        field: 'validationComments',
        current: 'Checked by hand',
        sheet: 'Cru Gospel (previously identified): Yes'
      }
    ])
  })

  it('plans nothing once the sheet values are already stored', () => {
    const plan = planImport(
      [sheetVideo],
      byId(current('vid_a', { ...sheetVideo.values }))
    )

    expect(plan.videos[0]).toEqual({
      videoId: 'vid_a',
      rows: [2],
      fills: {},
      conflicts: []
    })
  })

  it('reports ids that are not Videos', () => {
    const plan = planImport([sheetVideo], byId())

    expect(plan.videos).toEqual([])
    expect(plan.unknownVideos).toEqual([sheetVideo])
  })

  it('withholds gospel timestamps that would put start after end', () => {
    const plan = planImport(
      [sheetVideo],
      byId(current('vid_a', { gospelEndSeconds: 50 }))
    )

    expect(plan.videos[0].fills).not.toHaveProperty('gospelStartSeconds')
    expect(plan.videos[0].invalidGospelRange).toEqual({
      startSeconds: 100,
      endSeconds: 50
    })
  })
})

import {
  parseMediaValidationSheet,
  parseTimestamp,
  parseYesNo
} from './sheet'

// Mirrors the real export's quirks: trailing spaces and an in-cell line
// break in headers, plus columns the import ignores. All rows are made up.
const HEADER = [
  '"Gospel Presentation\n"',
  'Timestamp at START of Gospel Presentation ',
  'Timestamp at END of Gospel Presentation',
  '"Cru\nGospel Presentation INCLUDES Opportunity to Respond"',
  'Timestamp of END of Opportunity to Respond',
  'Cru Gospel (previously identified)',
  'Length',
  'Biblically Accurate Portrayal of Jesus',
  'Person of Jesus Displayed',
  'MCID',
  'Title',
  'Comments',
  'Plays'
].join(',')

function csv(...rows: string[]): string {
  return [HEADER, ...rows].join('\n')
}

describe('parseTimestamp', () => {
  it('parses H:MM:SS and MM:SS like videos-admin', () => {
    expect(parseTimestamp('2:02:13')).toBe(7333)
    expect(parseTimestamp('02:06:55')).toBe(7615)
    expect(parseTimestamp('4:05')).toBe(245)
    expect(parseTimestamp(' 0:00 ')).toBe(0)
  })

  it('returns null for empty and undefined for malformed values', () => {
    expect(parseTimestamp('  ')).toBeNull()
    expect(parseTimestamp('1:60')).toBeUndefined()
    expect(parseTimestamp('1:2:3')).toBeUndefined()
    expect(parseTimestamp('90s')).toBeUndefined()
  })
})

describe('parseYesNo', () => {
  it('maps Y/N case-insensitively', () => {
    expect(parseYesNo('Y')).toBe(true)
    expect(parseYesNo('yes')).toBe(true)
    expect(parseYesNo('n')).toBe(false)
    expect(parseYesNo('No')).toBe(false)
    expect(parseYesNo('')).toBeNull()
    expect(parseYesNo('maybe')).toBeUndefined()
  })
})

describe('parseMediaValidationSheet', () => {
  it('maps every column onto the Video field names', () => {
    const result = parseMediaValidationSheet(
      csv(
        'Y,1:02:03,1:10:00,Y,1:12:00,Y,1:30:00,N,Y,vid_a,Title A,Ends early,99'
      )
    )

    expect(result.videos).toEqual([
      {
        videoId: 'vid_a',
        rows: [2],
        values: {
          gospelPresentation: true,
          gospelStartSeconds: 3723,
          gospelEndSeconds: 4200,
          opportunityToRespond: true,
          opportunityToRespondEndSeconds: 4320,
          biblicallyAccuratePortrayal: false,
          personOfJesusDisplayed: true,
          validationComments:
            'Ends early\nCru Gospel (previously identified): Yes'
        }
      }
    ])
    expect(result.malformed).toEqual([])
  })

  it('leaves blank cells out instead of writing false or null', () => {
    const result = parseMediaValidationSheet(
      csv('N,,,N,,,0:30,,,vid_b,Title B,,1')
    )

    expect(result.videos[0].values).toEqual({
      gospelPresentation: false,
      opportunityToRespond: false
    })
  })

  it('uses the Cru Gospel line alone when there is no sheet comment', () => {
    const result = parseMediaValidationSheet(csv(',,,,,N,,,,vid_c,C,,'))

    expect(result.videos[0].values).toEqual({
      validationComments: 'Cru Gospel (previously identified): No'
    })
  })

  it('skips rows without an MCID or without validation data', () => {
    const result = parseMediaValidationSheet(
      csv('Y,,,N,,,,,,,No id,,', ',,,,,,1:00,,,vid_d,Only length,,5')
    )

    expect(result.videos).toEqual([])
    expect(result.rowsWithoutVideoId).toEqual([2])
    expect(result.videoIdsWithoutData).toEqual(['vid_d'])
    expect(result.totalRows).toBe(2)
  })

  it('collapses duplicate rows that agree and ignores empty duplicates', () => {
    const result = parseMediaValidationSheet(
      csv(
        'Y,,,N,,,,,,vid_e,E,,',
        ',,,,,,,,,vid_e,E (country variant),,',
        'y,,,n,,,,,,vid_e,E again,,'
      )
    )

    expect(result.videos).toEqual([
      {
        videoId: 'vid_e',
        rows: [2, 4],
        values: { gospelPresentation: true, opportunityToRespond: false }
      }
    ])
    expect(result.duplicateConflicts).toEqual([])
  })

  it('reports and skips a video whose duplicate rows disagree', () => {
    const result = parseMediaValidationSheet(
      csv('Y,,,N,,,,,,vid_f,F,,', 'N,,,N,,,,,,vid_f,F,,')
    )

    expect(result.videos).toEqual([])
    expect(result.duplicateConflicts).toEqual([
      {
        videoId: 'vid_f',
        rows: [2, 3],
        values: [
          { gospelPresentation: true, opportunityToRespond: false },
          { gospelPresentation: false, opportunityToRespond: false }
        ]
      }
    ])
  })

  it('reports malformed values and keeps the rest of the row', () => {
    const result = parseMediaValidationSheet(
      csv('Maybe,12:75,,Y,1:00,?,,,,vid_g,G,,')
    )

    expect(result.videos[0].values).toEqual({
      opportunityToRespond: true,
      opportunityToRespondEndSeconds: 60
    })
    expect(result.malformed).toEqual([
      {
        row: 2,
        videoId: 'vid_g',
        column: 'Gospel Presentation',
        value: 'Maybe'
      },
      {
        row: 2,
        videoId: 'vid_g',
        column: 'Timestamp at START of Gospel Presentation',
        value: '12:75'
      },
      {
        row: 2,
        videoId: 'vid_g',
        column: 'Cru Gospel (previously identified)',
        value: '?'
      }
    ])
  })

  it('fails loudly when an expected column is missing', () => {
    expect(() => parseMediaValidationSheet('MCID,Comments\nvid_h,x')).toThrow(
      'CSV is missing expected column(s): Gospel Presentation'
    )
  })
})

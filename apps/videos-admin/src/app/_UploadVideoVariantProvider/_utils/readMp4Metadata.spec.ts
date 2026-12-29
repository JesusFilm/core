import { box, mp4File, text } from './mp4File.mock'
import { readMp4Metadata } from './readMp4Metadata'

describe('readMp4Metadata', () => {
  it('reads duration, dimensions and codec of the video track', async () => {
    await expect(readMp4Metadata(mp4File())).resolves.toEqual({
      duration: 5,
      width: 1280,
      height: 720,
      videoCodec: 'hvc1'
    })
  })

  it('swaps dimensions of a track rotated by 90 degrees', async () => {
    await expect(
      readMp4Metadata(mp4File({ width: 1920, height: 1080, rotated: true }))
    ).resolves.toMatchObject({ width: 1080, height: 1920 })
  })

  it('reports no dimensions when there is no video track', async () => {
    await expect(
      readMp4Metadata(mp4File({ videoTrack: false }))
    ).resolves.toEqual({ duration: 5, width: 0, height: 0, videoCodec: null })
  })

  it('treats an unknown duration as zero', async () => {
    await expect(
      readMp4Metadata(mp4File({ durationMs: 0xffffffff }))
    ).resolves.toMatchObject({ duration: 0 })
  })

  it.each([
    ['is empty', new File([], 'empty.mp4')],
    ['is not an MP4', new File(['not a video at all'], 'text.mp4')],
    ['has no moov box', new File([box('ftyp'), box('mdat')], 'cut.mp4')],
    [
      'is cut off inside the moov box',
      new File([mp4File().slice(0, -200)], 'cut.mp4')
    ],
    [
      'has a truncated track header',
      new File(
        [
          box(
            'moov',
            box(
              'trak',
              box('tkhd'),
              box('mdia', box('hdlr', new Uint8Array(8), text('vide')))
            )
          )
        ],
        'bad.mp4'
      )
    ]
  ])('returns null when the file %s', async (_, file) => {
    await expect(readMp4Metadata(file)).resolves.toBeNull()
  })
})

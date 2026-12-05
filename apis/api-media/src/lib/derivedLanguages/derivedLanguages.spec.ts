import {
  clearVideoIdsCache,
  languagesFor,
  videoIdsWithLanguages
} from '@core/prisma/media/derivedLanguages'

import { prismaMock } from '../../../test/prismaMock'

describe('derivedLanguages', () => {
  beforeEach(() => clearVideoIdsCache())

  it('returns every requested video, sorted numerically', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        { root: 'a', id: 'a' },
        { root: 'a', id: 'child' },
        { root: 'b', id: 'b' }
      ])
      .mockResolvedValueOnce([
        { videoId: 'a', languageIds: ['1106'] },
        { videoId: 'child', languageIds: ['529', '1106'] }
      ])

    await expect(languagesFor(['a', 'b'])).resolves.toEqual(
      new Map([
        ['a', ['529', '1106']],
        ['b', []]
      ])
    )
  })

  it('shares one query between callers until the ttl passes', async () => {
    vi.useFakeTimers()
    prismaMock.$queryRaw.mockResolvedValue([{ id: 'a' }])

    await Promise.all([
      videoIdsWithLanguages(['529'], 1000),
      videoIdsWithLanguages(['529'], 1000)
    ])
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1001)
    await videoIdsWithLanguages(['529'], 1000)
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('does not keep a failed query', async () => {
    prismaMock.$queryRaw
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce([{ id: 'a' }])

    await expect(videoIdsWithLanguages(undefined, 1000)).rejects.toThrow('down')
    await expect(videoIdsWithLanguages(undefined, 1000)).resolves.toEqual(['a'])
  })
})

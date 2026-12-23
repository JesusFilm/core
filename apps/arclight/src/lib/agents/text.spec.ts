import { cleanText, summarize } from './text'

describe('cleanText', () => {
  it('trims surrounding whitespace', () => {
    expect(cleanText('यीशु ')).toBe('यीशु')
  })

  it('turns encoded carriage returns into paragraph breaks', () => {
    expect(cleanText('First.&#13;&#13;Second.')).toBe('First.\n\nSecond.')
  })

  it('decodes decimal, hex and named entities', () => {
    expect(cleanText('Tom &amp; Jerry&#x27;s &quot;film&quot; &#233;')).toBe(
      'Tom & Jerry\'s "film" é'
    )
  })

  it('leaves unknown or out-of-range entities alone', () => {
    expect(cleanText('&bogus; &#0; &#99999999;')).toBe(
      '&bogus; &#0; &#99999999;'
    )
  })
})

describe('summarize', () => {
  it('takes the first paragraph', () => {
    expect(summarize('One. Two.\n\nThree.')).toBe('One. Two.')
  })

  it('cuts a long paragraph at the last sentence that fits', () => {
    const sentence = 'Jesus teaches by the sea and the crowd listens. '
    const summary = summarize(sentence.repeat(10))
    expect(summary?.endsWith('listens.')).toBe(true)
    expect(summary?.length).toBeLessThanOrEqual(300)
  })

  it('cuts at a word with an ellipsis when no sentence ends early enough', () => {
    const summary = summarize('word '.repeat(100))
    expect(summary?.endsWith('word…')).toBe(true)
    expect(summary?.length).toBeLessThanOrEqual(301)
  })

  it('returns null for an empty description', () => {
    expect(summarize('  ')).toBeNull()
  })
})

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' '
}

const SNIPPET_MAX = 300

function decodeEntity(entity: string, body: string): string {
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X'
    const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
    if (!Number.isInteger(codePoint) || codePoint < 1 || codePoint > 0x10ffff)
      return entity
    return String.fromCodePoint(codePoint)
  }
  return NAMED_ENTITIES[body.toLowerCase()] ?? entity
}

/**
 * Catalog text as consumers should see it: HTML entities decoded, line
 * breaks normalized to \n, and surrounding whitespace trimmed.
 */
export function cleanText(value: string): string {
  return value
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, decodeEntity)
    .replace(/\r\n?/g, '\n')
    .trim()
}

/**
 * A short summary taken from the start of a description in the same
 * language: its first paragraph, cut at a sentence or word boundary.
 */
export function summarize(description: string): string | null {
  const paragraph = description
    .split(/\n\s*\n/)[0]
    ?.replace(/\s+/g, ' ')
    .trim()
  if (paragraph == null || paragraph === '') return null
  if (paragraph.length <= SNIPPET_MAX) return paragraph
  const head = paragraph.slice(0, SNIPPET_MAX)
  const sentenceEnd = Math.max(
    ...['. ', '! ', '? ', '。', '।', '؟ '].map((mark) => {
      const at = head.lastIndexOf(mark)
      return at < 0 ? -1 : at + mark.trimEnd().length
    })
  )
  if (sentenceEnd > SNIPPET_MAX / 3) return head.slice(0, sentenceEnd).trim()
  const wordEnd = head.lastIndexOf(' ')
  return `${(wordEnd > 0 ? head.slice(0, wordEnd) : head).trim()}…`
}

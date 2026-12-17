import { mediaStartInput } from './mediaJobContract'

describe('immutable upload manifests', () => {
  it('accepts ordinary Admin image declarations without claiming to validate transferred bytes', () => {
    const input = {
      journeyId: 'draft',
      idempotencyKey: 'image',
      kind: 'image_upload',
      file: {
        name: 'one.HEIC',
        mime: 'image/heic',
        size: 10_000_000,
        sha256: 'a'.repeat(64)
      }
    }
    expect(mediaStartInput.safeParse(input).success).toBe(true)
    expect(
      mediaStartInput.safeParse({
        ...input,
        file: { ...input.file, name: 'one.heif', mime: 'image/heif' }
      }).success
    ).toBe(true)
    expect(
      mediaStartInput.safeParse({
        ...input,
        file: { ...input.file, name: 'one.svg', mime: 'image/svg+xml' }
      }).success
    ).toBe(true)
    expect(
      mediaStartInput.safeParse({
        ...input,
        file: { ...input.file, size: 10_000_001 }
      }).success
    ).toBe(false)
  })

  it('admits exactly one decimal gigabyte of video and rejects overflow or a mismatched kind', () => {
    const input = {
      journeyId: 'draft',
      idempotencyKey: 'one-video',
      kind: 'video_upload',
      file: {
        name: 'synthetic.mp4',
        mime: 'video/mp4',
        size: 1_000_000_000,
        sha256: 'a'.repeat(64)
      }
    }
    expect(mediaStartInput.safeParse(input).success).toBe(true)
    expect(
      mediaStartInput.safeParse({
        ...input,
        file: { ...input.file, size: 1_000_000_001 }
      }).success
    ).toBe(false)
    expect(
      mediaStartInput.safeParse({ ...input, kind: 'image_upload' }).success
    ).toBe(false)
  })
})

describe('explicit requested-generation contract', () => {
  const request = {
    journeyId: 'draft',
    idempotencyKey: 'original-key',
    kind: 'image_generation',
    prompt: 'A quiet garden'
  }

  it('keeps the exact prompt for replay and requires no separate user permission or model intent flag', () => {
    expect(mediaStartInput.parse(request)).toEqual(request)
    expect(
      mediaStartInput.parse({ ...request, prompt: ' A quiet garden ' })
    ).toMatchObject({ prompt: ' A quiet garden ' })
    expect(
      mediaStartInput.safeParse({ ...request, accepted: true }).success
    ).toBe(false)
    expect(mediaStartInput.safeParse({ ...request, file: {} }).success).toBe(
      false
    )
  })

  it.each(['', '   ', 'x'.repeat(2049)])(
    'rejects invalid prompt bounds',
    (prompt) => {
      expect(mediaStartInput.safeParse({ ...request, prompt }).success).toBe(
        false
      )
    }
  )

  it('does not reinterpret ordinary edits, source selection or unaccepted suggestions as generation', () => {
    for (const input of [
      { ...request, kind: 'text_edit' },
      { ...request, kind: 'select_existing' },
      { ...request, kind: 'suggest_generation' },
      { journeyId: 'draft', idempotencyKey: 'key', prompt: 'A quiet garden' }
    ])
      expect(mediaStartInput.safeParse(input).success).toBe(false)
  })
})

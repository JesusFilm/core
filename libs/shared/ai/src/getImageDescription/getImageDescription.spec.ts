import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { withOpenrouterFallback } from '../openrouterModel'
import { createStubModel } from '../testModel'

import { getImageDescription } from './getImageDescription'

vi.mock('../openrouterModel', () => ({
  withOpenrouterFallback: vi.fn()
}))

const IMAGE_URL = 'https://example.com/image.jpg'

describe('getImageDescription', () => {
  const originalModels = process.env.IMAGE_DESCRIPTION_AI_MODELS

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (originalModels == null) {
      delete process.env.IMAGE_DESCRIPTION_AI_MODELS
    } else {
      process.env.IMAGE_DESCRIPTION_AI_MODELS = originalModels
    }
  })

  it('sends the image and prompt to the model and returns the description', async () => {
    const model = createStubModel({
      text: 'A person standing on a hill',
      supportedUrls: { 'image/*': [/^https?:\/\//] }
    })
    vi.mocked(withOpenrouterFallback).mockImplementation((operation) =>
      operation(model as never, new AbortController().signal)
    )

    const description = await getImageDescription({
      imageUrl: IMAGE_URL,
      prompt: 'Describe this image',
      modelNames: ['some/model']
    })

    expect(description).toBe('A person standing on a hill')

    const [call] = model.doGenerateCalls
    expect(call.prompt).toHaveLength(1)
    expect(call.prompt[0].role).toBe('user')

    const content = call.prompt[0].content as Array<{
      type: string
      text?: string
      mediaType?: string
      data?: { url?: URL }
    }>
    expect(content).toHaveLength(2)
    expect(content[0]).toMatchObject({
      type: 'text',
      text: 'Describe this image'
    })
    expect(content[1]).toMatchObject({ type: 'file', mediaType: 'image' })
    expect(String(content[1].data?.url)).toBe(IMAGE_URL)
  })

  it('throws when no model names are provided or configured', async () => {
    delete process.env.IMAGE_DESCRIPTION_AI_MODELS

    await expect(getImageDescription({ imageUrl: IMAGE_URL })).rejects.toThrow(
      'No model names provided'
    )
  })

  it('returns null when the model call fails', async () => {
    vi.mocked(withOpenrouterFallback).mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const description = await getImageDescription({
      imageUrl: IMAGE_URL,
      modelNames: ['some/model']
    })

    expect(description).toBeNull()
  })
})

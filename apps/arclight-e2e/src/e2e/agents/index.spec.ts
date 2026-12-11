import { expect, test } from '@playwright/test'
import type { APIRequestContext } from '@playwright/test'

import { getBaseUrl } from '../../framework/helpers'

async function getAgents(request: APIRequestContext, path: string) {
  const response = await request.get(`${await getBaseUrl()}/agents/v1${path}`, {
    headers: { 'x-api-key': 'demo' }
  })
  return response
}

test.describe('GET /agents/v1', () => {
  test('lists offered languages including English', async ({ request }) => {
    const response = await getAgents(request, '/languages')

    expect(response.status()).toBe(200)
    expect(response.headers()['ratelimit-limit']).toBeTruthy()
    const data = await response.json()

    const codes = data.languages.map(
      (language: { bcp47: string }) => language.bcp47
    )
    expect(codes).toContain('en')
  })

  test('searches videos by title', async ({ request }) => {
    const response = await getAgents(request, '/search?q=jesus')

    expect(response.status()).toBe(200)
    const data = await response.json()

    expect(data.results.length).toBeGreaterThan(0)
    expect(data.results[0].id).toEqual(expect.any(String))
  })

  test('returns a video in English and in Spanish', async ({ request }) => {
    const englishResponse = await getAgents(request, '/videos/1_jf6102-0-0')

    expect(englishResponse.status()).toBe(200)
    const english = await englishResponse.json()

    expect(english.language.bcp47).toBe('en')
    expect(english.media.hls).toEqual(expect.stringMatching(/.+/))
    expect(english.media.embed.html).toEqual(expect.stringMatching(/.+/))
    expect(english.terms).toMatchObject({
      attribution: expect.any(String),
      url: expect.any(String)
    })

    const spanishResponse = await getAgents(
      request,
      '/videos/1_jf6102-0-0?language=es'
    )

    expect(spanishResponse.status()).toBe(200)
    const spanish = await spanishResponse.json()

    expect(spanish.language.bcp47).toBe('es')
    expect(spanish.title).not.toBe(english.title)
  })

  test('returns not_offered for an unoffered language', async ({ request }) => {
    const response = await getAgents(
      request,
      '/videos/1_jf6102-0-0?language=zz'
    )

    expect(response.status()).toBe(404)
    const data = await response.json()

    expect(data.error).toBe('not_offered')
    expect(data.languages.length).toBeGreaterThan(0)
  })

  test('returns video_not_found for an unknown video', async ({ request }) => {
    const response = await getAgents(request, '/videos/not-a-video')

    expect(response.status()).toBe(404)
    const data = await response.json()

    expect(data.error).toBe('video_not_found')
  })

  test('pages through the children of a video', async ({ request }) => {
    const response = await getAgents(
      request,
      '/videos/1_jf-0-0/children?limit=5'
    )

    expect(response.status()).toBe(200)
    const data = await response.json()

    expect(data.children).toHaveLength(5)
    expect(data.nextCursor).toEqual(expect.any(String))
  })

  test('serves the OpenAPI document', async ({ request }) => {
    const response = await getAgents(request, '/openapi.json')

    expect(response.status()).toBe(200)
    const data = await response.json()

    expect(data.openapi).toEqual(expect.any(String))
    expect(Object.keys(data.paths).length).toBeGreaterThan(0)
  })
})

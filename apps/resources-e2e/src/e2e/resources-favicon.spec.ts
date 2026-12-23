import { expect, test } from '@playwright/test'

// On jesusfilm.org only some paths reach apps/resources (see workers/jf-proxy);
// /journeys* is one of them and /watch* is not.
test('Resources favicons are images served under /journeys', async ({
  page
}) => {
  await page.goto('/resources')

  const hrefs = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute('href') ?? '')
    )

  expect(hrefs.length).toBeGreaterThan(0)
  for (const href of hrefs) {
    expect(href).toMatch(/^\/journeys\//)

    const response = await page.request.get(href)
    expect(response.headers()['content-type']).toContain('image/')
  }
})

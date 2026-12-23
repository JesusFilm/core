import { expect, test } from '@playwright/test'

test('sample docs e2e test', async ({ page }) => {
  await page.goto('/')

  const url = page.url()
  console.log('Current URL:', url)

  await expect(page).toHaveURL(/.*docs/)
})

import { expect, test } from '@playwright/test'

test('Authentication', async ({ page }) => {
  await page.goto('/')

  await expect(
    page.getByRole('button', { name: 'Sign in with Google' })
  ).toBeVisible()
})

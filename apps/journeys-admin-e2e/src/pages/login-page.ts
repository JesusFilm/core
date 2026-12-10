/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { expect } from '@playwright/test'
import type { Page, Response } from 'playwright-core'

import { getEmail, getPassword } from '../framework/helpers'

async function findAdminJourneysSchemaError(
  response: Response
): Promise<Error | undefined> {
  if (response.status() !== 400) return

  try {
    const request = response.request().postDataJSON() as {
      operationName?: string
    } | null
    if (request?.operationName !== 'GetAdminJourneys') return

    const body = (await response.json()) as {
      errors?: Array<{ extensions?: { code?: string } }>
    }
    if (
      body.errors?.some(
        (error) => error.extensions?.code === 'GRAPHQL_VALIDATION_FAILED'
      )
    ) {
      return new Error(
        `The Journeys Admin gateway at ${new URL(response.url()).origin} ` +
          'rejected GetAdminJourneys with GRAPHQL_VALIDATION_FAILED. ' +
          'Check that the preview uses a gateway schema compatible with its Admin build.'
      )
    }
  } catch {
    // Unrelated HTTP 400 responses can carry non-JSON bodies.
  }
}

export class LoginPage {
  readonly page: Page

  constructor(page: Page) {
    this.page = page
  }

  async fillExistingEmail(email: string): Promise<void> {
    await this.page
      .getByPlaceholder('Enter your email address here')
      .fill(email)
    await expect(this.page.locator('input[type="email"]')).toHaveValue(email)
  }

  async fillExistingPassword(password: string): Promise<void> {
    await this.page.getByPlaceholder('Enter Password').fill(password)
  }

  async clickSubmitButton(): Promise<void> {
    await this.page.locator('button[type="submit"]').click()
  }

  async waitUntilDiscoverPageLoaded() {
    // 90s: cold Vercel SSR + TeamProvider Apollo query can take >65s on first run
    await expect(
      this.page.getByRole('button', { name: 'Create Custom Journey' })
    ).toBeEnabled({ timeout: 90000 })
  }

  private async submitPasswordAndWaitForDiscoverPage(): Promise<void> {
    let checkResponse!: (response: Response) => Promise<void>
    const schemaFailure = new Promise<never>((_, reject) => {
      checkResponse = async (response) => {
        const error = await findAdminJourneysSchemaError(response)
        if (error != null) reject(error)
      }
    })

    // Listen before submitting. The discover query can run during navigation.
    this.page.on('response', checkResponse)
    try {
      await Promise.race([
        this.clickSubmitButton().then(() => this.waitUntilDiscoverPageLoaded()),
        schemaFailure
      ])
    } finally {
      this.page.off('response', checkResponse)
    }
  }

  async login(accountKey: string = 'admin'): Promise<void> {
    const email = await getEmail(accountKey)
    await this.fillExistingEmail(email)
    await this.clickSubmitButton()
    const password = await getPassword(accountKey)
    await this.fillExistingPassword(password)
    await this.submitPasswordAndWaitForDiscoverPage()
  }

  async logInWithCreatedNewUser(userName: string) {
    await this.fillExistingEmail(userName)
    console.log(`userName : ${userName}`)
    await this.clickSubmitButton()
    const password = await getPassword()
    await this.fillExistingPassword(password)
    await this.submitPasswordAndWaitForDiscoverPage()
  }
}

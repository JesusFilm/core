import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
      // Prod runs on wrangler.toml's compatibility_date (2026-11-01), which is
      // newer than the workerd binary installed with the repo's
      // @cloudflare/vitest-pool-workers supports. Tests run on the newest date
      // that binary knows; raise this when the pool is upgraded.
      miniflare: { compatibilityDate: '2026-08-18' }
    })
  ],
  test: {
    globals: true,
    reporters: ['default']
  }
})

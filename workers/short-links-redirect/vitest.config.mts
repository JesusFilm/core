import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.toml' } })],
  resolve: {
    alias: {
      '@core/shared/worker-test': fileURLToPath(
        new URL('../../libs/shared/worker-test/src/index.ts', import.meta.url)
      )
    }
  },
  test: {
    globals: true,
    reporters: ['default']
  }
})

import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

import suites from '../../tools/scripts/mcp-unit-suites.json'
import base from './vitest.config.mts'

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    ...base.test,
    include: suites['api-mcp'].files,
    passWithNoTests: false,
    retry: 0,
    coverage: {
      ...base.test?.coverage,
      include: [
        'apis/api-mcp/src/**/*.ts',
        'tools/scripts/mcp-local.ts',
        'tools/scripts/mcp-{acceptance,operations,release}.mjs'
      ],
      exclude: ['**/*.spec.ts', '**/*.spec.mjs', 'apis/api-mcp/src/index.ts'],
      reportsDirectory: 'coverage/apis/api-mcp'
    }
  }
})

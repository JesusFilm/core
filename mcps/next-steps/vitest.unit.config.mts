import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

import suites from '../../tools/scripts/mcp-unit-suites.json'
import base from './vitest.config.mts'

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    ...base.test,
    include: suites['mcp-next-steps'].files,
    passWithNoTests: false,
    retry: 0,
    coverage: {
      ...base.test?.coverage,
      include: [
        'mcps/next-steps/src/**/*.ts',
        'tools/scripts/mcp-local.ts',
        'tools/scripts/mcp-connect.mjs',
        'tools/scripts/mcp-{acceptance,operations,release}.mjs'
      ],
      exclude: [
        '**/*.spec.ts',
        '**/*.spec.mjs',
        'mcps/next-steps/src/index.ts'
      ],
      reportsDirectory: 'coverage/mcps/next-steps'
    }
  }
})

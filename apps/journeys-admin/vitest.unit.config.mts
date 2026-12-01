import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

import suites from '../../tools/scripts/mcp-unit-suites.json'
import base from './vitest.config.mts'

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    ...base.test,
    include: suites['journeys-admin'].files.map((file) =>
      file.slice('apps/journeys-admin/'.length)
    ),
    passWithNoTests: false,
    retry: 0,
    coverage: {
      ...base.test?.coverage,
      // External paths lift the uncovered-file scan above this root, where the
      // inherited dotfile exclusion can prune the entire Admin source tree.
      allowExternal: false,
      include: ['src/**/*.{ts,tsx}', 'pages/**/*.{ts,tsx}']
    }
  }
})

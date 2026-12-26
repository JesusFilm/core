import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

import suites from '../../tools/scripts/mcp-unit-suites.json'
import base from './vitest.config.mts'

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    ...base.test,
    include: suites['api-journeys'].files.map((file) =>
      file.slice('apis/api-journeys/'.length)
    ),
    passWithNoTests: false,
    retry: 0,
    coverage: {
      ...base.test?.coverage,
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['cobertura', 'json']
    }
  }
})

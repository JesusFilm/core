import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    reporters: ['default'],
    coverage: {
      enabled: true,
      provider: 'v8',
      include: ['**/*.{js,cjs,mjs,ts,mts,cts,jsx,tsx}'],
      exclude: [
        'coverage/**',
        '**/*.d.mts',
        '**/*{.,-}{test,spec}.?(c|m)[jt]s?(x)',
        '**/vitest.config.*'
      ],
      reporter: ['cobertura'],
      reportsDirectory: '../../../coverage/libs/shared/eslint-rules'
    },
    passWithNoTests: true
  }
})

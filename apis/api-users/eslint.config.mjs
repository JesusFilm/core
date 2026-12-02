import yogaConfig from '../../libs/shared/eslint/yogaWithReactEmail.mjs'

export default [
  ...yogaConfig,
  {
    rules: {
      // Consume only the extracted module's entry points while the standalone
      // rollback wrapper remains an Nx application.
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: [
            '@core/agent-authorization',
            '@core/agent-authorization/config',
            '@core/agent-authorization/identity'
          ],
          depConstraints: [{ sourceTag: '*', onlyDependOnLibsWithTags: ['*'] }]
        }
      ]
    }
  }
]

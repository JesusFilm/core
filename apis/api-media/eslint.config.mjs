import apiConfig from '../../libs/shared/eslint/api.mjs'

export default [
  ...apiConfig,
  {
    // A Variant write must be followed by a reindex, revalidate and updatedAt
    // bump, which only the Variant service does (core #10898).
    files: ['**/*.ts'],
    ignores: [
      '**/*.spec.ts',
      '**/schema/videoVariant/service/**',
      '**/scripts/**'
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.property.name=/^(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)$/][callee.object.property.name="videoVariant"]',
          message:
            'Write VideoVariant rows through apis/api-media/src/schema/videoVariant/service.'
        }
      ]
    }
  }
]

import { defineConfig } from '@graphql-hive/gateway'

import { serverHost } from '@core/yoga/serverHost'

import { commonConfig } from './src/common.config'

// configuration specific to development
export const gatewayConfig = defineConfig({
  ...commonConfig,
  host: serverHost(process.env),
  supergraph: './apis/api-gateway/schema.graphql',
  graphiql: {
    title: '[DEV] api-gateway'
  }
})

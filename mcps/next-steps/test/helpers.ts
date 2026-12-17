import { readConfig } from '../src/config'

export const config = () => ({
  ...readConfig({
    MCP_AUTH_MODE: 'disabled',
    MCP_PUBLIC_URL: 'http://127.0.0.1:4010/mcp'
  }),
  port: 0
})

import { readConfig } from './config'

const valid = {
  MCP_AUTH_MODE: 'disabled',
  MCP_PUBLIC_URL: 'http://localhost:4010/mcp'
}

describe('MCP configuration', () => {
  it('keeps stage limits and readiness admission when redundant environment keys are omitted', () => {
    expect(readConfig(valid)).toMatchObject({
      port: 4010,
      requestDeadlineMs: 20000,
      drainDeadlineMs: 10000,
      maxRequestBytes: 278528,
      maxResponseBytes: 1048576,
      maxConcurrentRequests: 64,
      admissionEnabled: true
    })
  })

  it.each([
    {},
    { ...valid, MCP_AUTH_MODE: 'enabled' },
    { ...valid, MCP_AUTH_MODE: 'granted-reads' },
    { ...valid, MCP_PUBLIC_URL: 'http://example.com/mcp' },
    { ...valid, MCP_PUBLIC_URL: 'https://user:secret@example.com/mcp' },
    { ...valid, MCP_PUBLIC_URL: 'https://example.com/ready' },
    { ...valid, MCP_REQUEST_DEADLINE_MS: '20001' },
    { ...valid, MCP_PORT: '12abc' },
    { ...valid, MCP_MAX_RESPONSE_BYTES: '0' },
    { ...valid, MCP_ISSUER_URL: 'not a url' },
    { ...valid, MCP_AUTHORITY_URL: 'not a url' },
    { ...valid, MCP_AUTHORITY_URL: 'https://private.example/internal' },
    { ...valid, MCP_ADMISSION_ENABLED: 'yes' },
    { ...valid, MCP_ADMISSION_ENABLED: '' },
    { ...valid, MCP_HOST: '' }
  ])('fails closed on invalid configuration %#', (env) => {
    expect(() => readConfig(env)).toThrow()
  })

  it('accepts deployment-specific origins and paths without enabling identity', () => {
    const result = readConfig({
      ...valid,
      MCP_PUBLIC_URL: 'https://mcp.example.com/agents/mcp',
      MCP_ISSUER_URL: 'https://auth.example.com',
      MCP_GATEWAY_URL: 'https://gateway.example.com/graphql'
    })
    expect(result.publicUrl.pathname).toBe('/agents/mcp')
    expect(result.requestDeadlineMs).toBe(20000)
    expect(result.gatewayUrl?.hostname).toBe('gateway.example.com')
  })

  it('requires all granted-read participants and a separate exchange credential', () => {
    const result = readConfig({
      ...valid,
      MCP_AUTH_MODE: 'granted-reads',
      MCP_ISSUER_URL: 'http://localhost:4002',
      MCP_AUTHORITY_URL: 'http://127.0.0.1:4002',
      MCP_GATEWAY_URL: 'http://127.0.0.1:4000',
      MCP_EXCHANGE_CLIENT_SECRET: 'synthetic-read-exchange-credential-32bytes'
    })
    expect(result.exchangeSecret).toBe(
      'synthetic-read-exchange-credential-32bytes'
    )
  })

  it('keeps public discovery issuer separate from the private authority transport', () => {
    const result = readConfig({
      ...valid,
      MCP_ISSUER_URL: 'https://issuer.example',
      MCP_AUTHORITY_URL: 'https://users.internal'
    })
    expect(result.issuerUrl?.origin).toBe('https://issuer.example')
    expect(result.authorityUrl?.origin).toBe('https://users.internal')
  })

  it('never derives private transport from the public issuer in granted mode', () => {
    expect(() =>
      readConfig({
        ...valid,
        MCP_AUTH_MODE: 'granted-reads',
        MCP_ISSUER_URL: 'https://issuer.example',
        MCP_GATEWAY_URL: 'https://gateway.example',
        MCP_EXCHANGE_CLIENT_SECRET: 'controlled-exchange-credential-at-least-32'
      })
    ).toThrow('private authority')
  })
})

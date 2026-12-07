import { mcpPublicUrl } from './mcpPublicUrl'

describe('public MCP endpoint', () => {
  it.each(['https://mcp.example/mcp', 'http://127.0.0.1:4010/mcp'])(
    'preserves the full resource path for %s',
    (url) => {
      expect(mcpPublicUrl({ MCP_PUBLIC_URL: url })).toBe(url)
    }
  )

  it.each([
    undefined,
    '',
    'invalid',
    'http://remote.example/mcp',
    'https://mcp.example',
    'https://mcp.example/internal',
    'https://user:secret@mcp.example/mcp',
    'https://mcp.example/mcp?token=secret',
    'https://mcp.example/mcp#fragment'
  ])('withholds invalid endpoint %s', (url) => {
    expect(mcpPublicUrl({ MCP_PUBLIC_URL: url })).toBeNull()
  })
})

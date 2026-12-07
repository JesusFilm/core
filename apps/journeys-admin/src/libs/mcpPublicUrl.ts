/** Full public resource URL, kept separate from the OAuth issuer. */
export function mcpPublicUrl(
  env: Record<string, string | undefined>
): string | null {
  try {
    if (!env.MCP_PUBLIC_URL) return null
    const url = new URL(env.MCP_PUBLIC_URL)
    if (
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        )) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/mcp'
    )
      return null
    return url.href
  } catch {
    return null
  }
}

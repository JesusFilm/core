export const agentOAuthPath = '/api/agent-oauth'

/** Public browser endpoint only. Private service addresses never select consent. */
export function agentIssuer(
  env: Record<string, string | undefined>
): string | undefined {
  if (!env.MCP_ISSUER_URL) return
  try {
    const issuer = new URL(env.MCP_ISSUER_URL)
    if (
      (issuer.protocol !== 'https:' &&
        !(
          issuer.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(issuer.hostname)
        )) ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash ||
      issuer.pathname !== '/' ||
      (env.AUTH_ISSUER && new URL(env.AUTH_ISSUER).origin !== issuer.origin)
    )
      return
    return issuer.origin
  } catch {
    return
  }
}

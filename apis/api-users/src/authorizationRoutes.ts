const publicRoutes: Array<{ path: RegExp; methods: readonly string[] }> = [
  {
    path: /^\/\.well-known\/(openid-configuration|oauth-authorization-server)$/,
    methods: ['GET']
  },
  { path: /^\/jwks$/, methods: ['GET'] },
  { path: /^\/auth(?:\/[A-Za-z0-9_-]+)?$/, methods: ['GET', 'POST'] },
  { path: /^\/(reg|token)$/, methods: ['POST'] },
  { path: /^\/interaction\/[A-Za-z0-9_-]+$/, methods: ['GET'] },
  {
    path: /^\/interaction\/[A-Za-z0-9_-]+\/(details|review|decision)$/,
    methods: ['POST', 'OPTIONS']
  },
  { path: /^\/connections$/, methods: ['POST', 'OPTIONS'] },
  { path: /^\/connections\/active-edit$/, methods: ['POST', 'OPTIONS'] },
  { path: /^\/connections\/completion$/, methods: ['POST', 'OPTIONS'] },
  { path: /^\/connections\/banner-start$/, methods: ['POST', 'OPTIONS'] },
  { path: /^\/connections\/banner-completion$/, methods: ['POST', 'OPTIONS'] },
  { path: /^\/connection-completion$/, methods: ['POST'] },
  {
    path: /^\/connections\/[A-Za-z0-9-]{1,128}\/(review|approve|access-options|access-review|access-approve|disconnect|members|name)$/,
    methods: ['POST', 'OPTIONS']
  }
]
const privateRoutes: Array<{ path: RegExp; methods: readonly string[] }> = [
  { path: /^\/token\/introspection$/, methods: ['POST'] },
  {
    path: /^\/internal\/permissions\/(begin|status|complete|retire-account)$/,
    methods: ['POST']
  },
  {
    path: /^\/internal\/reads\/(authenticate|activity|media-check|media-upload-check|purge-complete|connections|exchange|fence|prepare|accept|settle|deny)$/,
    methods: ['POST']
  },
  {
    path: /^\/internal\/reads\/media-jobs\/(lifecycle|prepare|settle|accept|deny)$/,
    methods: ['POST']
  },
  { path: /^\/internal\/operations$/, methods: ['POST'] }
]

export function canonicalRequestPath(
  url: string | undefined
): string | undefined {
  if (!url || !url.startsWith('/')) return
  const path = url.split('?')[0]
  if (
    /[\\#%]/.test(path) ||
    [...path].some((character) => character.charCodeAt(0) <= 32)
  )
    return
  if (path.includes('//')) return
  try {
    if (new URL(url, 'http://request.invalid').pathname !== path) return
  } catch {
    return
  }
  return path
}

export function authorizationRoute(
  path: string,
  method: string,
  visibility: 'public' | 'private'
): 'allowed' | 'method' | 'unknown' {
  const route = (visibility === 'public' ? publicRoutes : privateRoutes).find(
    (route) => route.path.test(path)
  )
  if (!route) return 'unknown'
  return route.methods.includes(method) ? 'allowed' : 'method'
}

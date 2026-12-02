import { z } from 'zod'

import { readConfig } from '@core/agent-authorization/config'

export function usersAuthorizationEnabled(env: NodeJS.ProcessEnv): boolean {
  return (
    z
      .enum(['true', 'false'])
      .default('false')
      .parse(env.USERS_AUTHORIZATION_ENABLED) === 'true'
  )
}

export function readUsersAuthorizationConfig(env: NodeJS.ProcessEnv) {
  if (!usersAuthorizationEnabled(env)) return
  const config = readConfig(env)
  const privateOrigin = new URL(
    z.string().url().parse(env.USERS_AUTHORIZATION_PRIVATE_ORIGIN)
  )
  if (
    !['http:', 'https:'].includes(privateOrigin.protocol) ||
    privateOrigin.username ||
    privateOrigin.password ||
    privateOrigin.search ||
    privateOrigin.hash ||
    privateOrigin.pathname !== '/' ||
    privateOrigin.host === new URL(config.AUTH_ISSUER).host
  )
    throw new Error('Separate private Users origin required')
  const users = new URL(z.string().url().parse(env.PG_DATABASE_URL_USERS))
  const authority = new URL(config.PG_DATABASE_URL_USERS_AUTH)
  if (
    users.hostname !== authority.hostname ||
    users.port !== authority.port ||
    users.pathname !== authority.pathname ||
    (users.searchParams.get('schema') ?? 'public') !==
      (authority.searchParams.get('schema') ?? 'public') ||
    users.username === authority.username
  )
    throw new Error(
      'Separate authorization role in the same Users database required'
    )
  return {
    config,
    privateHost: privateOrigin.host,
    publicHost: new URL(config.AUTH_ISSUER).host
  }
}

/** Local API listeners are private; deployed containers retain their bind. */
export function serverHost(env: NodeJS.ProcessEnv): string {
  return (
    env.API_HOST ?? (env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
  )
}

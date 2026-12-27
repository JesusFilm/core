import { isSafeRelativePath } from '../isSafeRelativePath'

/** Return a local router path. Without a known origin only root-relative input is allowed. */
export function getLocalRedirect(
  value: string | string[] | null | undefined,
  origin?: string
): string | undefined {
  if (typeof value !== 'string' || /[\\\t\r\n]/.test(value)) return
  if (
    !isSafeRelativePath(value) &&
    (origin == null || !/^https?:\/\/[^/]/i.test(value))
  )
    return

  const base = origin ?? 'https://admin.nextstep.is'
  try {
    const url = new URL(value, base)
    if (url.origin !== base || url.username !== '' || url.password !== '')
      return

    // Validate the normalized path, but keep escapes intact for navigation.
    const path = decodeURIComponent(url.pathname)
    if (!isSafeRelativePath(path) || path.includes('\\')) return
    return url.pathname + url.search + url.hash
  } catch {
    return
  }
}

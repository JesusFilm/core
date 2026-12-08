// Returns why a slug is not public-style, or undefined if it is. Mirrors the
// letter/number classes and hyphen rules isPublicSlug (api-media) enforces,
// so forms neither reject slugs the server allows nor send ones it rejects.
export function getSlugFormatError(slug: string): string | undefined {
  const hasUppercase = /\p{Lu}/u.test(slug)
  const hasSpaces = /\s/.test(slug)
  if (hasUppercase && hasSpaces)
    return 'Slug must be all lowercase and cannot contain spaces'
  if (hasUppercase) return 'Slug must be all lowercase'
  if (hasSpaces) return 'Slug cannot contain spaces'
  // Anything left over that isn't a lowercase letter, number or hyphen
  // (underscores included) is not a public-style slug.
  if (/[^\p{L}\p{N}-]/u.test(slug))
    return 'Slug can only contain lowercase letters, numbers and hyphens'
  // Hyphens must separate non-empty letter/number runs.
  if (/^-|-$|--/.test(slug))
    return 'Slug cannot start or end with a hyphen, or contain repeated hyphens'
  return undefined
}

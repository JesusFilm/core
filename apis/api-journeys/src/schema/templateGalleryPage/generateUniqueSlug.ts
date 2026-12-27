import { GraphQLError } from 'graphql'
import { customAlphabet } from 'nanoid'
import slugify from 'slugify'

import { prisma } from '@core/prisma/journeys/client'

// Lowercase + digits only. Default `nanoid` includes uppercase, hyphens, and
// underscores — `_` would later fail SLUG_PATTERN and render the page
// unreachable by slug, so we restrict the alphabet up front.
const slugSuffix = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 6)

export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  // Service / infra
  'admin',
  'api',
  'app',
  'auth',
  'graphql',
  'health',
  'public',
  'static',
  'webhook',
  'webhooks',
  // Product paths
  'journey',
  'journeys',
  'templates',
  'collections',
  'campaign',
  'campaigns',
  // Auth / account flows (current + likely future)
  'login',
  'logout',
  'signin',
  'signup',
  'sign-in',
  'sign-up',
  'register',
  'account',
  'settings',
  'profile',
  'me',
  // Next.js & framework conventions
  '_next',
  '_app',
  '_document',
  '_error',
  'assets',
  'favicon-ico',
  'robots-txt',
  'sitemap-xml',
  // HTTP error pages
  '404',
  '500',
  // Marketing / convention-grabby paths
  'dashboard',
  'home',
  'index'
])

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const SLUG_MAX_LENGTH = 200

export class SlugReservedError extends GraphQLError {
  constructor(slug: string) {
    super(`slug "${slug}" is reserved`, {
      extensions: { code: 'BAD_USER_INPUT', field: 'slug' }
    })
  }
}

export class SlugTakenError extends GraphQLError {
  constructor() {
    super('slug already in use', {
      extensions: { code: 'BAD_USER_INPUT', field: 'slug' }
    })
  }
}

export class SlugInvalidError extends GraphQLError {
  constructor() {
    super('slug must contain only lowercase letters, numbers, and hyphens', {
      extensions: { code: 'BAD_USER_INPUT', field: 'slug' }
    })
  }
}

/**
 * Normalise a title or name to a slug base: slugify lower strict, truncated to
 * SLUG_MAX_LENGTH so the resulting slug never overflows the public-query regex
 * (which rejects slugs longer than 200 chars). Throws SlugReservedError when
 * the result is in `reserved`, or empty with nothing slugifiable behind it
 * (punctuation/symbols only).
 *
 * A title written only in a script slugify does not transliterate (Chinese,
 * Japanese, Korean, Hindi, Kannada, …) slugifies to empty even though it is a
 * perfectly good title, so it falls back to `${fallbackPrefix}-xxxxxx`
 * instead of refusing creation. The random suffix keeps two such titles from
 * colliding on the same base; callers still de-duplicate against existing
 * slugs via `firstFreeSlug`.
 */
export function slugBase(
  source: string,
  reserved: ReadonlySet<string> = RESERVED_SLUGS,
  fallbackPrefix = 'page'
): string {
  const normalized = slugify(source, { lower: true, strict: true })
  if (normalized === '') {
    if (!/[\p{L}\p{N}]/u.test(source)) {
      throw new SlugReservedError('(empty)')
    }
    return `${fallbackPrefix}-${slugSuffix()}`
  }
  if (reserved.has(normalized)) {
    throw new SlugReservedError(normalized)
  }
  return normalized.slice(0, SLUG_MAX_LENGTH)
}

/**
 * The first of `base`, `base-2` … `base-50` not in `taken`, falling back to a
 * 6-char nanoid suffix beyond 50 collisions (statistically improbable).
 */
export function firstFreeSlug(
  base: string,
  taken: ReadonlySet<string>
): string {
  if (!taken.has(base)) return base
  for (let suffix = 2; suffix <= 50; suffix++) {
    const suffixPart = `-${suffix}`
    const candidate = `${base.slice(0, SLUG_MAX_LENGTH - suffixPart.length)}${suffixPart}`
    if (!taken.has(candidate)) return candidate
  }
  // Pathological — 50 collisions on the same base. Fall back to entropy.
  const randomSuffix = `-${slugSuffix()}`
  return `${base.slice(0, SLUG_MAX_LENGTH - randomSuffix.length)}${randomSuffix}`
}

/**
 * Generate a unique slug for a TemplateGalleryPage from a title.
 *
 * Single SELECT to fetch all colliding slugs (cheap; bounded by team activity),
 * then picks the first non-conflicting suffix (see `firstFreeSlug`).
 *
 * Caller is responsible for catching P2002 from the subsequent INSERT and retrying
 * once if the title was the source of the slug (TOCTOU window). DB unique index
 * is the ultimate backstop.
 */
export async function generateUniqueSlug(
  title: string,
  excludeId?: string
): Promise<string> {
  const base = slugBase(title)
  const collisions = await prisma.templateGalleryPage.findMany({
    where: { slug: { startsWith: base } },
    select: { id: true, slug: true }
  })
  const taken = new Set(
    collisions.filter((c) => c.id !== excludeId).map((c) => c.slug)
  )
  return firstFreeSlug(base, taken)
}

/**
 * Validate a user-supplied slug (used by templateGalleryPageUpdate when the
 * publisher edits the slug directly). Normalizes via slugify, then enforces
 * shape, reserved list, and uniqueness against all rows except the page
 * being updated.
 */
export async function validateUserSuppliedSlug(
  rawSlug: string,
  excludeId: string
): Promise<string> {
  const slug = slugify(rawSlug, { lower: true, strict: true })
  if (!SLUG_PATTERN.test(slug) || slug.length > SLUG_MAX_LENGTH) {
    throw new SlugInvalidError()
  }
  if (RESERVED_SLUGS.has(slug)) {
    throw new SlugReservedError(slug)
  }
  const existing = await prisma.templateGalleryPage.findFirst({
    where: { slug, NOT: { id: excludeId } },
    select: { id: true }
  })
  if (existing != null) throw new SlugTakenError()
  return slug
}

/**
 * HTTP preconditions (RFC 9110 §13.2.2) evaluated against an R2 object's
 * metadata, for the cases R2 cannot answer itself: HEAD (`bucket.head` takes
 * no conditions) and choosing between 304 and 412 after `bucket.get` reports
 * that a condition failed without saying which one.
 */

import { parseHttpDate } from './httpDate'

export type PreconditionOutcome = 'proceed' | 'not-modified' | 'failed'

interface Validators {
  httpEtag: string
  uploaded: Date
}

const ENTITY_TAG = /(W\/)?"[^"]*"/g

function entityTags(value: string): string[] {
  return value.match(ENTITY_TAG) ?? []
}

function isWeak(tag: string): boolean {
  return tag.startsWith('W/')
}

function opaque(tag: string): string {
  return isWeak(tag) ? tag.slice(2) : tag
}

/** If-Match: strong comparison, `*` matches any current representation. */
function strongMatch(header: string, etag: string): boolean {
  if (header.trim() === '*') return true
  return entityTags(header).some(
    (tag) => !isWeak(tag) && !isWeak(etag) && tag === etag
  )
}

/** If-None-Match: weak comparison, `*` matches any current representation. */
function weakMatch(header: string, etag: string): boolean {
  if (header.trim() === '*') return true
  return entityTags(header).some((tag) => opaque(tag) === opaque(etag))
}

/** Last-Modified as sent, which has whole-second precision. */
function lastModified(object: Validators): number {
  return Math.floor(object.uploaded.getTime() / 1000) * 1000
}

/**
 * Evaluates the GET/HEAD preconditions in RFC 9110 order: If-Match (or, only
 * without it, If-Unmodified-Since) first, then If-None-Match (or, only without
 * it, If-Modified-Since).
 */
export function evaluatePreconditions(
  headers: Headers,
  object: Validators
): PreconditionOutcome {
  const ifMatch = headers.get('if-match')
  if (ifMatch !== null) {
    if (!strongMatch(ifMatch, object.httpEtag)) return 'failed'
  } else {
    const ifUnmodifiedSince = parseHttpDate(headers.get('if-unmodified-since'))
    if (
      ifUnmodifiedSince !== null &&
      lastModified(object) > ifUnmodifiedSince
    ) {
      return 'failed'
    }
  }

  const ifNoneMatch = headers.get('if-none-match')
  if (ifNoneMatch !== null) {
    return weakMatch(ifNoneMatch, object.httpEtag) ? 'not-modified' : 'proceed'
  }
  const ifModifiedSince = parseHttpDate(headers.get('if-modified-since'))
  if (ifModifiedSince !== null && lastModified(object) <= ifModifiedSince) {
    return 'not-modified'
  }
  return 'proceed'
}

/**
 * The request's conditional headers as R2's `onlyIf` should see them: R2
 * applies every header it is given, so drop the date condition that RFC 9110
 * says to ignore when the matching entity-tag condition is present, and any
 * date that is not an HTTP-date (R2 may parse what RFC 9110 says to ignore).
 */
export function onlyIfHeaders(headers: Headers): Headers {
  const out = new Headers()
  const copy = (name: string): void => {
    const value = headers.get(name)
    if (value !== null) out.set(name, value)
  }
  const copyDate = (name: string): void => {
    const value = headers.get(name)
    if (value !== null && parseHttpDate(value) !== null) out.set(name, value)
  }
  if (headers.has('if-match')) copy('if-match')
  else copyDate('if-unmodified-since')
  if (headers.has('if-none-match')) copy('if-none-match')
  else copyDate('if-modified-since')
  return out
}

import { z } from 'zod'

import type { PrismaClient } from '@core/prisma/journeys/client'
import {
  type MediaResolutionSource,
  type ReadyMedia,
  mediaCommandNames,
  mediaSourceKey,
  readyImage,
  readyVideo
} from '@core/yoga/mcp/mediaContract'
import {
  type ReadRequest,
  boundedJson,
  internalSignature,
  readFailure,
  readRequest
} from '@core/yoga/mcp/readContract'

import { mediaLibraryAllowed } from './mcpAuthoringDecision'
import type { MediaProjection } from './mcpMedia'
import type { JourneyReadsConfig } from './mcpReads'
import { structureInverseSchema } from './mcpStructureState'

export interface MediaClientConfig {
  url: string
  internalSecret: string
}
export async function mediaRequest(
  config: MediaClientConfig,
  credential: string,
  body: Record<string, unknown>,
  signal: AbortSignal = AbortSignal.timeout(15000)
): Promise<unknown> {
  try {
    signal.throwIfAborted()
    const input = { credential, ...body }
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-mcp-signature': internalSignature(
          credential,
          JSON.stringify(input),
          config.internalSecret
        )
      },
      body: JSON.stringify(input),
      redirect: 'error',
      signal
    })
    const value = z
      .object({
        data: z.unknown().optional(),
        error: z
          .enum([
            'ACCESS_DENIED_OR_NOT_FOUND',
            'DEPENDENCY_UNAVAILABLE',
            'VALIDATION_FAILED',
            'LIMIT_EXCEEDED',
            'REVISION_CONFLICT',
            'IDEMPOTENCY_KEY_REUSED'
          ])
          .optional()
      })
      .strict()
      .parse(await boundedJson(new Response(response.body)))
    if (
      value.error === 'IDEMPOTENCY_KEY_REUSED' ||
      value.error === 'LIMIT_EXCEEDED'
    ) {
      const request = readRequest.parse(body.request)
      if (
        (request.tool === 'journey_media_start' &&
          request.input.kind === 'image_generation') ||
        (request.tool === 'journey_media_cancel' &&
          value.error === 'IDEMPOTENCY_KEY_REUSED')
      )
        return readFailure.parse({
          contractVersion: '1',
          kind: 'read_failure',
          code: value.error
        })
    }
    if (value.error) throw new Error(value.error)
    if (!response.ok || !value.data) throw new Error('DEPENDENCY_UNAVAILABLE')
    return value.data
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (
      [
        'ACCESS_DENIED_OR_NOT_FOUND',
        'DEPENDENCY_UNAVAILABLE',
        'VALIDATION_FAILED',
        'LIMIT_EXCEEDED',
        'REVISION_CONFLICT'
      ].includes(code)
    )
      throw error
    throw new Error('DEPENDENCY_UNAVAILABLE', { cause: error })
  }
}
export function hasMediaCommands(request: ReadRequest): boolean {
  return (
    request.tool === 'journey_edit' &&
    request.input.commands.some(
      (command) =>
        command.type === 'card_starter_apply' ||
        (mediaCommandNames as readonly string[]).includes(command.type)
    )
  )
}

function videoSource(row: {
  source: unknown
  videoId: unknown
  videoVariantLanguageId: unknown
}): MediaResolutionSource {
  if (typeof row.videoId !== 'string') throw new Error('VALIDATION_FAILED')
  if (
    row.source === 'internal' &&
    typeof row.videoVariantLanguageId === 'string'
  )
    return {
      source: 'internal',
      videoId: row.videoId,
      languageId: row.videoVariantLanguageId
    }
  if (row.source === 'mux' || row.source === 'youTube')
    return { source: row.source, videoId: row.videoId }
  throw new Error('VALIDATION_FAILED')
}

function historyMediaSources(
  changes: unknown,
  direction: 'undo' | 'redo'
): MediaResolutionSource[] {
  const sources = new Map<string, MediaResolutionSource>()
  const add = (source: MediaResolutionSource) =>
    sources.set(mediaSourceKey(source), source)
  const parsed = z.array(structureInverseSchema).safeParse(changes)
  if (parsed.success)
    for (const inverse of parsed.data)
      for (const change of inverse.blocks) {
        const row = direction === 'undo' ? change.before : change.after
        if (row.deletedAt !== null) continue
        if (
          row.typename === 'ImageBlock' &&
          row.src &&
          change.fields.some((field) => ['src', 'deletedAt'].includes(field))
        )
          add({ source: 'history', blockId: change.id })
        if (
          row.typename === 'VideoBlock' &&
          row.videoId &&
          change.fields.some((field) =>
            [
              'source',
              'videoId',
              'videoVariantLanguageId',
              'deletedAt',
              'startAt',
              'endAt',
              'objectFit',
              'subtitleLanguageId',
              'showGeneratedSubtitles',
              'muted',
              'autoplay'
            ].includes(field)
          )
        )
          add(videoSource(row))
      }
  return [...sources.values()]
}

export function historyMediaInspectionSources(
  changes: unknown,
  direction: 'undo' | 'redo'
): MediaResolutionSource[] {
  return historyMediaSources(changes, direction).filter(
    ({ source }) => source === 'history' || source === 'mux'
  )
}

/** Inspect Media-owned provenance without resolving provider metadata or authorizing a restore. */
export async function inspectHistoryMedia(
  config: JourneyReadsConfig,
  credential: string,
  permitId: string,
  request: Extract<ReadRequest, { tool: 'journey_history' }>,
  entry: { id: string; changes: unknown },
  direction: 'undo' | 'redo',
  signal?: AbortSignal
): Promise<{ requiresMediaLibrary: boolean }> {
  const sources = historyMediaInspectionSources(entry.changes, direction)
  if (!sources.length) return { requiresMediaLibrary: false }
  if (!config.media) throw new Error('DEPENDENCY_UNAVAILABLE')
  return z
    .object({ requiresMediaLibrary: z.boolean() })
    .strict()
    .parse(
      await mediaRequest(
        config.media,
        credential,
        {
          permitId,
          request,
          sources,
          history: { entryId: entry.id, direction }
        },
        signal
      )
    )
}

/** Resolve outside the content transaction. The captured source gate remains
 * a dependency through final acceptance and the durable executor receipt.
 */
export async function resolveEditMedia(
  config: JourneyReadsConfig & { media: MediaClientConfig },
  credential: string,
  permitId: string,
  request: Extract<
    ReadRequest,
    { tool: 'journey_edit' | 'journey_undo' | 'journey_redo' }
  >,
  db: PrismaClient,
  connectionId: string,
  historyGeneration: number,
  journey: { website: boolean | null; languageId: string }
): Promise<MediaProjection & { requiresMediaLibrary: boolean }> {
  const sources = new Map<string, MediaResolutionSource>()
  const add = (source: MediaResolutionSource) =>
    sources.set(mediaSourceKey(source), source)
  const video = (row: Parameters<typeof videoSource>[0]) =>
    add(videoSource(row))
  if (request.tool === 'journey_edit') {
    const duplicates = request.input.commands.filter(
      (command) =>
        command.type === 'step_duplicate' || command.type === 'block_duplicate'
    )
    if (duplicates.length) {
      const rows = await db.block.findMany({
        where: { journeyId: request.input.journeyId, deletedAt: null },
        take: 100001
      })
      if (rows.length > 100000) throw new Error('LIMIT_EXCEEDED')
      for (const command of duplicates) {
        if (!('id' in command.source)) continue
        const sourceId = command.source.id
        const queue = rows.filter((row) => row.id === sourceId)
        for (let index = 0; index < queue.length; index++) {
          if (queue.length > 200) throw new Error('LIMIT_EXCEEDED')
          const row = queue[index]
          if (row.typename === 'ImageBlock' && row.src)
            add({ source: 'existingImage', blockId: row.id })
          if (row.typename === 'VideoBlock' && row.videoId) video(row)
          queue.push(...rows.filter((child) => child.parentBlockId === row.id))
        }
      }
    }
    for (const command of request.input.commands) {
      if (command.type === 'image_set' && command.source) add(command.source)
      if (command.type === 'video_source_set') add(command.source)
      if (command.type === 'media_slot_set') add(command.media.source)
      if (command.type === 'card_starter_apply') add(command.starter.source)
      if (command.type === 'video_settings_set') {
        const previous = request.input.commands.find(
          (candidate) =>
            candidate.type === 'video_source_set' &&
            JSON.stringify(candidate.block) === JSON.stringify(command.block)
        )
        if (previous?.type === 'video_source_set') add(previous.source)
        else if ('id' in command.block) {
          const block = await db.block.findFirst({
            where: {
              id: command.block.id,
              journeyId: request.input.journeyId,
              deletedAt: null,
              typename: 'VideoBlock'
            }
          })
          if (!block) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
          video(block)
        } else throw new Error('VALIDATION_FAILED')
      }
    }
  } else if (
    request.tool === 'journey_undo' ||
    request.tool === 'journey_redo'
  ) {
    const history = await db.mcpEditHistory.findFirst({
      where: {
        id: request.input.entryId,
        namespaceId: connectionId,
        journeyId: request.input.journeyId,
        historyGeneration
      }
    })
    for (const source of historyMediaSources(
      history?.changes,
      request.tool === 'journey_undo' ? 'undo' : 'redo'
    ))
      add(source)
  }
  if (
    request.tool === 'journey_edit' &&
    !hasMediaCommands(request) &&
    sources.size === 0
  )
    return {
      sources: new Map(),
      requiresMediaLibrary: false,
      website: journey.website,
      languageId: journey.languageId
    }
  const requestedSources = [...sources.values()]
  const needsLibraryAccess = requestedSources.some(({ source }) =>
    ['library', 'history', 'existingImage', 'mux'].includes(source)
  )
  const allowLibrary =
    needsLibraryAccess &&
    (await mediaLibraryAllowed(
      config,
      credential,
      request,
      request.input.expectedRevision
    ))
  const response = z
    .object({
      sources: z.record(z.string(), z.union([readyImage, readyVideo])),
      requiresMediaLibrary: z.boolean()
    })
    .parse(
      await mediaRequest(config.media, credential, {
        permitId,
        request,
        sources: requestedSources,
        ...(allowLibrary ? { mediaLibraryAllowed: true } : {})
      })
    )
  const values = new Map<string, ReadyMedia>(Object.entries(response.sources))
  if ([...sources.keys()].some((key) => !values.has(key)))
    throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
  return {
    sources: values,
    requiresMediaLibrary: response.requiresMediaLibrary,
    website: journey.website,
    languageId: journey.languageId
  }
}

import { InMemoryTransport } from '@modelcontextprotocol/server'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv'
import { z } from 'zod'

import { editInput } from '@core/yoga/mcp/editContract'
import {
  type MediaAvailability,
  configuredMedia,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import {
  mediaCommandNames,
  mediaSearchInput
} from '@core/yoga/mcp/mediaContract'
import { mediaStartInput } from '@core/yoga/mcp/mediaJobContract'

import { projectMediaTools, readMediaAvailability } from './mediaCapabilities'
import { createProtocolServer } from './protocol'

const command = (type: string) => ({ properties: { type: { const: type } } })
const tools = [
  {
    name: 'journey_edit',
    inputSchema: {
      anyOf: [
        command('typography_set'),
        command('image_set'),
        command('card_starter_apply')
      ]
    }
  },
  { name: 'journey_media_search', inputSchema: {} },
  { name: 'journey_media_start', inputSchema: {} },
  { name: 'journey_media_status', inputSchema: {} },
  { name: 'journey_read', inputSchema: {} }
]

describe('media discovery', () => {
  it.each([false, true])(
    'projects search and image selection while retaining direct Mux attachment, mediaLibrary=%s',
    (enabled) => {
      const projected = projectMediaTools<{
        name: string
        inputSchema: Record<string, unknown>
      }>(
        [
          {
            name: 'journey_media_search',
            inputSchema: z.toJSONSchema(mediaSearchInput, { io: 'input' })
          },
          {
            name: 'journey_edit',
            inputSchema: z.toJSONSchema(editInput, { io: 'input' })
          }
        ],
        configuredMedia({ MCP_MEDIA_ENABLED: 'true' }),
        enabled ? ['mediaLibrary'] : []
      )
      const search = new AjvJsonSchemaValidator().getValidator(
        projected[0].inputSchema
      )
      for (const source of ['library', 'history', 'mux'])
        expect(search({ journeyId: 'journey', source }).valid).toBe(enabled)
      for (const input of [
        { source: 'internal', query: 'Jesus' },
        { source: 'languages', query: 'Spanish' },
        { source: 'youTube', videoId: 'abcdefghijk' }
      ])
        expect(search({ journeyId: 'journey', ...input }).valid).toBe(true)
      const edit = new AjvJsonSchemaValidator().getValidator(
        projected[1].inputSchema
      )
      const accepts = (command: Record<string, unknown>) =>
        edit({
          journeyId: 'journey',
          expectedRevision: '1',
          idempotencyKey: 'controlled-edit-key',
          commands: [command]
        }).valid
      for (const source of [
        { source: 'library', id: 'asset' },
        { source: 'history', blockId: 'image' }
      ]) {
        expect(
          accepts({ type: 'image_set', block: { id: 'image' }, source })
        ).toBe(enabled)
        expect(
          accepts({
            type: 'media_slot_set',
            target: { slot: 'social' },
            media: { kind: 'image', source }
          })
        ).toBe(enabled)
      }
      expect(
        accepts({
          type: 'video_source_set',
          block: { id: 'video' },
          source: { source: 'mux', videoId: 'ready-upload' }
        })
      ).toBe(true)
      expect(
        accepts({ type: 'image_set', block: { id: 'image' }, alt: 'Updated' })
      ).toBe(true)
    }
  )

  it.each([
    ['disabled', unavailableMedia('disabled')],
    ['unreachable', unavailableMedia('unavailable')],
    ['source-only', configuredMedia({ MCP_MEDIA_ENABLED: 'true' })],
    [
      'image-upload-only',
      configuredMedia({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED: 'true'
      })
    ],
    [
      'uploads with generation disabled',
      configuredMedia({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED: 'true',
        MCP_VIDEO_UPLOADS_ENABLED: 'true',
        MCP_IMAGE_GENERATION_ENABLED: 'false'
      })
    ],
    [
      'all media',
      configuredMedia({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED: 'true',
        MCP_VIDEO_UPLOADS_ENABLED: 'true',
        MCP_IMAGE_GENERATION_ENABLED: 'true',
        UNSPLASH_ACCESS_KEY: 'controlled-key'
      })
    ]
  ] satisfies Array<[string, MediaAvailability]>)(
    'keeps SDK tool descriptions consistent with names and schemas for %s',
    async (_label, media) => {
      const server = createProtocolServer({
        read: vi.fn(async () => ({
          contractVersion: '1' as const,
          journeys: [],
          mediaAvailability: media
        })),
        authorizeOutput: vi.fn(),
        settleOutput: vi.fn()
      })
      const [client, owner] = InMemoryTransport.createLinkedPair()
      let requestId = 0
      const pending = new Map<number, (message: unknown) => void>()
      client.onmessage = (message) => {
        if ('id' in message && typeof message.id === 'number') {
          pending.get(message.id)?.(message)
          pending.delete(message.id)
        }
      }
      const request = async (
        method: string,
        params: Record<string, unknown>
      ) => {
        const id = ++requestId
        const response = new Promise<unknown>((resolve) =>
          pending.set(id, resolve)
        )
        await client.send({ jsonrpc: '2.0', id, method, params })
        return response
      }
      await server.connect(owner)
      await client.start()
      try {
        await request('initialize', {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'controlled-discovery', version: '1' }
        })
        await client.send({
          jsonrpc: '2.0',
          method: 'notifications/initialized'
        })
        const response = z
          .object({
            result: z.object({
              tools: z.array(
                z.object({
                  name: z.string(),
                  description: z.string(),
                  inputSchema: z.record(z.string(), z.unknown())
                })
              )
            })
          })
          .parse(await request('tools/list', {})).result.tools
        const names = response.map((tool) => tool.name)
        const jobs =
          media.imageUploads || media.videoUploads || media.imageGeneration
        expect(names.includes('journey_media_search')).toBe(media.sources)
        expect(names.includes('journey_media_start')).toBe(jobs)
        expect(names.includes('journey_media_report_failure')).toBe(
          media.imageUploads
        )
        for (const tool of response) {
          for (const reference of tool.description.match(
            /journeys?_[a-z_]+/g
          ) ?? [])
            expect(
              names.includes(reference) ||
                JSON.stringify(tool.inputSchema).includes(
                  '"const":"' + reference + '"'
                ),
              tool.name + ' references ' + reference
            ).toBe(true)
        }
        const edit = response.find((tool) => tool.name === 'journey_edit')!
        for (const command of [...mediaCommandNames, 'card_starter_apply']) {
          expect(edit.description.includes(command)).toBe(media.sources)
          expect(
            JSON.stringify(edit.inputSchema).includes(
              '"const":"' + command + '"'
            )
          ).toBe(media.sources)
        }
        const descriptions = response.map((tool) => tool.description).join(' ')
        expect(descriptions.includes('Unsplash')).toBe(media.unsplash)
        expect(
          descriptions.includes('Upload images with journey_media_start')
        ).toBe(media.imageUploads)
        expect(
          descriptions.includes('Upload videos with journey_media_start')
        ).toBe(media.videoUploads)
        expect(
          descriptions.includes(
            'Generate only when explicitly requested with journey_media_start'
          )
        ).toBe(media.imageGeneration)
        if (jobs) {
          const status = response.find(
            (tool) => tool.name === 'journey_media_status'
          )!
          const validateStatus = new AjvJsonSchemaValidator().getValidator(
            status.inputSchema
          )
          const identity = {
            journeyId: 'journey',
            jobId: '11111111-1111-4111-8111-111111111111'
          }
          for (const [fields, valid] of [
            [{}, media.imageGeneration],
            [{ resume: true }, media.imageGeneration],
            [{ resume: false }, media.imageGeneration],
            [{ kind: 'image_upload' }, media.imageUploads],
            [{ kind: 'video_upload' }, media.videoUploads],
            [{ kind: 'image_generation' }, false],
            [{ kind: 'image_upload', resume: true }, false],
            [{ kind: 'video_upload', resume: false }, false]
          ] as const) {
            expect(
              validateStatus({ ...identity, ...fields }).valid,
              JSON.stringify(fields)
            ).toBe(valid)
          }
          expect(
            status.description.includes('For generated images omit kind')
          ).toBe(media.imageGeneration)
          expect(status.description.includes('resume: true')).toBe(
            media.imageGeneration
          )
          if (!media.imageGeneration) {
            expect(status.inputSchema.required).toContain('kind')
            expect(status.inputSchema.properties).not.toHaveProperty('resume')
            expect(status.description).not.toMatch(
              /generation|generated|Prompts/
            )
          }
          const start = response.find(
            (tool) => tool.name === 'journey_media_start'
          )!
          expect(start.description.includes('image upload')).toBe(
            media.imageUploads
          )
          expect(start.description.includes('video upload')).toBe(
            media.videoUploads
          )
          expect(start.description.includes('image_generation')).toBe(
            media.imageGeneration
          )
          if (media.imageUploads) {
            expect(start.description).toContain(
              'immediately call journey_media_report_failure'
            )
            const report = response.find(
              (tool) => tool.name === 'journey_media_report_failure'
            )!
            expect(report.description).toContain('HTTP 415')
            expect(JSON.stringify(report.inputSchema)).toContain('415')
          }
          const schema = JSON.stringify(start.inputSchema)
          expect(schema.includes('image_upload')).toBe(media.imageUploads)
          expect(schema.includes('video_upload')).toBe(media.videoUploads)
          expect(schema.includes('image_generation')).toBe(
            media.imageGeneration
          )
        }
      } finally {
        await client.close()
        await server.close()
      }
    }
  )

  it('filters unavailable alternatives in the actual job input schema', () => {
    const media = configuredMedia({
      MCP_MEDIA_ENABLED: 'true',
      MCP_IMAGE_UPLOADS_ENABLED: 'true'
    })
    const projected = projectMediaTools(
      [
        {
          name: 'journey_media_start',
          inputSchema: z.toJSONSchema(mediaStartInput)
        }
      ],
      media
    )
    const wireSchema = JSON.stringify(projected[0].inputSchema)
    expect(wireSchema).toContain('image_upload')
    expect(wireSchema).not.toContain('video_upload')
    expect(wireSchema).not.toContain('image_generation')
  })

  it('keeps content tools and commands when the participant is disabled or unreachable', () => {
    for (const state of ['disabled', 'unavailable'] as const) {
      const projected = projectMediaTools(tools, unavailableMedia(state))
      expect(projected.map((tool) => tool.name)).toEqual([
        'journey_edit',
        'journey_read'
      ])
      expect(projected[0].inputSchema).toEqual({
        anyOf: [command('typography_set')]
      })
    }
  })

  it('advertises source selection independently of allocation and treats old owners conservatively', () => {
    expect(
      projectMediaTools(
        tools,
        configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
      ).map((tool) => tool.name)
    ).toEqual(['journey_edit', 'journey_media_search', 'journey_read'])
    expect(readMediaAvailability(undefined).state).toBe('unavailable')
    expect(tools[0].inputSchema.anyOf).toHaveLength(3)
  })
})

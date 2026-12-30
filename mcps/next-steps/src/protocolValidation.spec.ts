import {
  InMemoryTransport,
  createMcpHandler
} from '@modelcontextprotocol/server'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv'
import { z } from 'zod'

import {
  assertDynamicRequest,
  dynamicPolicy
} from '@core/yoga/mcp/accessPolicy'
import { editInput, operationReceipt } from '@core/yoga/mcp/editContract'
import {
  configuredMedia,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import { mediaStatusInput } from '@core/yoga/mcp/mediaJobContract'
import {
  boundedJson,
  isContentWrite,
  maxToolInputBytes,
  readRequest
} from '@core/yoga/mcp/readContract'

import { createProtocolServer } from './protocol'
import type { ReadSession } from './reads'

describe('completion verifier transport', () => {
  it('serves the completion verifier request as modern JSON without a legacy session', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: [],
      nextCursor: null
    })
    const handler = createMcpHandler(
      () =>
        createProtocolServer({
          read,
          authorizeOutput: vi.fn(),
          settleOutput: vi.fn()
        }),
      { responseMode: 'json' }
    )
    const response = await handler.fetch(
      new Request('https://mcp.example/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'tools/call',
          'Mcp-Name': 'journeys_list'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'journeys_list',
            arguments: { limit: 1 },
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
              'io.modelcontextprotocol/clientInfo': {
                name: 'nextsteps-connection-verifier',
                version: '1'
              }
            }
          }
        })
      })
    )
    expect(await response.clone().json()).not.toHaveProperty('error')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toMatchObject({
      id: 1,
      result: { structuredContent: { journeys: [], nextCursor: null } }
    })
    expect(read).toHaveBeenCalledWith({
      tool: 'journeys_list',
      input: { limit: 1 }
    })
    await handler.close()
  })
})

async function withProtocol(
  read: ReadSession['read'],
  inspect: (
    call: (name: string, input: Record<string, unknown>) => Promise<unknown>,
    listTools: () => Promise<unknown>,
    initialization: unknown
  ) => Promise<void>,
  features?: ReadSession['features']
) {
  const server = createProtocolServer({
    read,
    features,
    authorizeOutput: vi.fn(),
    settleOutput: vi.fn(async () => undefined)
  })
  const [client, owner] = InMemoryTransport.createLinkedPair()
  let id = 0
  let receive: ((message: unknown) => void) | undefined
  client.onmessage = (message) => {
    if ('id' in message && message.id === id) receive?.(message)
  }
  async function request(method: string, params: Record<string, unknown>) {
    const response = new Promise<unknown>((resolve) => {
      receive = resolve
    })
    await client.send({ jsonrpc: '2.0', id: ++id, method, params })
    return response
  }
  await server.connect(owner)
  await client.start()
  try {
    const initialization = await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'controlled-validation', version: '1' }
    })
    await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    await inspect(
      (name, input) => request('tools/call', { name, arguments: input }),
      () => request('tools/list', {}),
      initialization
    )
  } finally {
    await client.close()
    await server.close()
  }
}

const toolFailure = z.object({
  result: z.object({
    isError: z.literal(true),
    structuredContent: z.object({
      contractVersion: z.literal('1'),
      code: z.string()
    })
  })
})

describe('authoring capability discovery', () => {
  it.each(
    ['enabled', 'disabled', 'missing'].flatMap((evaluation) =>
      ['full', 'upload-only', 'disabled', 'unavailable'].map(
        (configuration) => ({
          evaluation,
          configuration
        })
      )
    )
  )(
    'uses advertised validation rules with $evaluation features and $configuration media',
    async ({ evaluation, configuration }) => {
      const media =
        configuration === 'disabled' || configuration === 'unavailable'
          ? unavailableMedia(configuration)
          : configuredMedia({
              MCP_MEDIA_ENABLED: 'true',
              MCP_IMAGE_UPLOADS_ENABLED: 'true',
              MCP_VIDEO_UPLOADS_ENABLED: 'true',
              MCP_IMAGE_GENERATION_ENABLED: String(configuration === 'full')
            })
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: media
      })
      await withProtocol(
        read,
        async (call, listTools) => {
          const discovery = z
            .object({
              result: z.object({
                tools: z.array(
                  z.object({
                    name: z.string(),
                    inputSchema: z.record(z.string(), z.unknown())
                  })
                )
              })
            })
            .parse(await listTools()).result.tools
          read.mockClear()
          for (const tool of [
            'journey_media_search',
            'journey_edit',
            'journey_media_status'
          ]) {
            const response = await call(tool, {})
            const failure = z
              .object({
                result: z.object({
                  isError: z.literal(true),
                  structuredContent: z.object({
                    code: z.literal('VALIDATION_FAILED'),
                    fieldRules: z.record(z.string(), z.unknown()).optional(),
                    retry: z.string().optional()
                  })
                })
              })
              .parse(response).result.structuredContent
            expect(failure.fieldRules).toEqual(
              discovery.find(({ name }) => name === tool)?.inputSchema
            )
            if (!failure.fieldRules) {
              expect(failure.retry).toContain('tools/list')
              continue
            }
            const validate = new AjvJsonSchemaValidator().getValidator(
              failure.fieldRules
            )
            const libraryEnabled = evaluation === 'enabled'
            if (tool === 'journey_media_search') {
              for (const source of ['library', 'history', 'mux'])
                expect(validate({ journeyId: 'journey', source }).valid).toBe(
                  libraryEnabled
                )
              expect(
                validate({ journeyId: 'journey', source: 'languages' }).valid
              ).toBe(true)
            }
            if (tool === 'journey_edit') {
              for (const source of [
                { source: 'library', id: 'asset' },
                { source: 'history', blockId: 'image' }
              ])
                expect(
                  validate({
                    journeyId: 'journey',
                    expectedRevision: '1',
                    idempotencyKey: 'controlled-edit-key',
                    commands: [
                      { type: 'image_set', block: { id: 'image' }, source }
                    ]
                  }).valid
                ).toBe(media.sources && libraryEnabled)
              expect(JSON.stringify(failure.fieldRules)).not.toContain(
                '"const":"card_chat_set"'
              )
            }
            if (tool === 'journey_media_status') {
              const identity = {
                journeyId: 'journey',
                jobId: '11111111-1111-4111-8111-111111111111'
              }
              expect(validate(identity).valid).toBe(media.imageGeneration)
              expect(validate({ ...identity, resume: true }).valid).toBe(
                media.imageGeneration
              )
              expect(
                validate({ ...identity, kind: 'image_upload' }).valid
              ).toBe(true)
              if (!media.imageGeneration)
                expect(JSON.stringify(failure.fieldRules)).not.toContain(
                  'resume'
                )
            }
          }
          expect(read).not.toHaveBeenCalled()
        },
        evaluation === 'missing'
          ? undefined
          : async () => (evaluation === 'enabled' ? ['mediaLibrary'] : [])
      )
    }
  )

  it('directs local validation failures without a listing to current tools/list', async () => {
    const read = vi.fn<ReadSession['read']>()
    await withProtocol(read, async (call) => {
      for (const tool of [
        'journey_media_search',
        'journey_edit',
        'journey_media_status'
      ]) {
        const response = await call(tool, {})
        expect(response).toMatchObject({
          result: {
            isError: true,
            structuredContent: {
              code: 'VALIDATION_FAILED',
              retry: expect.stringContaining('tools/list')
            }
          }
        })
        expect(JSON.stringify(response)).not.toContain('fieldRules')
      }
      expect(read).not.toHaveBeenCalled()
    })
  })

  it.each(['features', 'owner'] as const)(
    'discards prior validation rules when a new listing fails at %s',
    async (failure) => {
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
      })
      const features = vi
        .fn<NonNullable<ReadSession['features']>>()
        .mockResolvedValue(['mediaLibrary'])
      await withProtocol(
        read,
        async (call, listTools) => {
          await listTools()
          if (failure === 'features')
            features.mockRejectedValueOnce(
              new Error('controlled-feature-failure')
            )
          else read.mockRejectedValueOnce(new Error('DEPENDENCY_UNAVAILABLE'))
          expect(await listTools()).toHaveProperty('error')
          read.mockClear()
          const response = await call('journey_media_search', {})
          expect(response).toMatchObject({
            result: {
              structuredContent: {
                code: 'VALIDATION_FAILED',
                retry: expect.stringContaining('tools/list')
              }
            }
          })
          expect(JSON.stringify(response)).not.toContain('fieldRules')
          expect(read).not.toHaveBeenCalled()
        },
        features
      )
    }
  )

  it('refreshes corrective help when the evaluated feature projection changes', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: [],
      mediaAvailability: configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
    })
    const features = vi
      .fn<NonNullable<ReadSession['features']>>()
      .mockResolvedValueOnce(['mediaLibrary'])
      .mockResolvedValue([])
    await withProtocol(
      read,
      async (call, listTools) => {
        await listTools()
        expect(
          JSON.stringify(await call('journey_media_search', {}))
        ).toContain('"const":"library"')
        await listTools()
        expect(
          JSON.stringify(await call('journey_media_search', {}))
        ).not.toContain('"const":"library"')
      },
      features
    )
  })

  it.each(['image_upload', 'video_upload'] as const)(
    'keeps permitted direct %s and attachment usable with library access off',
    async (kind) => {
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: configuredMedia({
          MCP_MEDIA_ENABLED: 'true',
          MCP_IMAGE_UPLOADS_ENABLED: 'true',
          MCP_VIDEO_UPLOADS_ENABLED: 'true'
        })
      })
      await withProtocol(
        read,
        async (call, listTools) => {
          await listTools()
          read.mockClear()
          read.mockResolvedValue({ contractVersion: '1', state: 'ready' })
          const jobId = '11111111-1111-4111-8111-111111111111'
          const image = kind === 'image_upload'
          const requests = [
            {
              tool: 'journey_media_start',
              input: {
                journeyId: 'journey',
                idempotencyKey: 'controlled-upload-key',
                kind,
                file: {
                  name: image ? 'image.png' : 'video.mp4',
                  mime: image ? 'image/png' : 'video/mp4',
                  size: 100,
                  sha256: 'a'.repeat(64)
                }
              }
            },
            {
              tool: 'journey_media_status',
              input: { journeyId: 'journey', jobId, kind }
            },
            {
              tool: 'journey_edit',
              input: {
                journeyId: 'journey',
                expectedRevision: '1',
                idempotencyKey: 'controlled-attach-key',
                commands: [
                  image
                    ? {
                        type: 'image_set',
                        block: { id: 'image' },
                        source: { source: 'upload', jobId }
                      }
                    : {
                        type: 'video_source_set',
                        block: { id: 'video' },
                        source: { source: 'mux', videoId: 'ready-upload' }
                      }
                ]
              }
            }
          ]
          for (const { tool, input } of requests)
            expect(await call(tool, input)).toMatchObject({
              result: { structuredContent: { state: 'ready' } }
            })
          expect(read.mock.calls.map(([request]) => request)).toEqual(requests)
        },
        async () => []
      )
    }
  )

  it.each(
    ['enabled', 'disabled', 'unavailable', 'missing'].flatMap((evaluation) =>
      ['sources', 'uploads', 'generation', 'unsplash'].map((configuration) => ({
        evaluation,
        configuration
      }))
    )
  )(
    'projects media help and valid examples with $evaluation evaluation and $configuration',
    async ({ evaluation, configuration }) => {
      const media = configuredMedia({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED:
          configuration === 'uploads' || configuration === 'generation'
            ? 'true'
            : 'false',
        MCP_VIDEO_UPLOADS_ENABLED:
          configuration === 'uploads' || configuration === 'generation'
            ? 'true'
            : 'false',
        MCP_IMAGE_GENERATION_ENABLED:
          configuration === 'generation' ? 'true' : 'false',
        ...(configuration === 'unsplash'
          ? { UNSPLASH_ACCESS_KEY: 'controlled-key' }
          : {})
      })
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: media
      })
      await withProtocol(
        read,
        async (_call, listTools) => {
          const { tools } = z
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
            .parse(await listTools()).result
          const edit = tools.find(({ name }) => name === 'journey_edit')!
          const search = tools.find(
            ({ name }) => name === 'journey_media_search'
          )!
          const enabled = evaluation === 'enabled'
          expect(search.description.includes('image library/history')).toBe(
            enabled
          )
          expect(search.description.includes('ready Mux media')).toBe(enabled)
          expect(search.description.includes('Unsplash')).toBe(media.unsplash)
          expect(edit.description.includes('approved library image')).toBe(
            enabled
          )
          expect(edit.description).toContain(
            'Attach an authorized ready direct upload by Mux ID'
          )
          expect(edit.description).toContain('current connection and journey')
          const validate = new AjvJsonSchemaValidator().getValidator(
            edit.inputSchema
          )
          const examples = [
            ...edit.description.matchAll(/```json\n(.*?)\n```/gs)
          ]
          expect(examples.length).toBeGreaterThan(0)
          for (const example of examples) {
            const result = validate({
              journeyId: 'journey',
              expectedRevision: '1',
              idempotencyKey: 'controlled-example-key',
              commands: JSON.parse(example[1])
            })
            expect(
              result.valid,
              JSON.stringify({ example: example[1], result })
            ).toBe(true)
          }
          const schema = JSON.stringify(edit.inputSchema)
          for (const source of ['library', 'history'])
            expect(schema.includes(`"const":"${source}"`)).toBe(enabled)
          expect(schema).toContain('"const":"upload"')
          expect(schema).toContain('"const":"mux"')
          expect(tools.some(({ name }) => name === 'journey_media_start')).toBe(
            configuration === 'uploads' || configuration === 'generation'
          )
          if (!enabled && configuration === 'sources') {
            expect(edit.description).not.toContain(
              'look for a relevant existing image using journey_media_search'
            )
            expect(edit.description).not.toContain(
              'suitable already available image'
            )
          }
        },
        evaluation === 'missing'
          ? undefined
          : async () => (evaluation === 'enabled' ? ['mediaLibrary'] : [])
      )
    }
  )

  it.each(['disabled', 'enabled', 'missing'] as const)(
    'advertises commands, media slots and guidance with %s capabilities',
    async (context) => {
      const features =
        context === 'enabled'
          ? ([
              'aiChatEditor',
              'websiteMode',
              'editJourneyTrackingMetrics'
            ] as const)
          : []
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
      })
      await withProtocol(
        read,
        async (_call, listTools) => {
          const { tools } = z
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
            .parse(await listTools()).result
          const tool = tools.find(({ name }) => name === 'journey_edit')!
          const schema = z.fromJSONSchema(tool.inputSchema)
          const accepts = (command: Record<string, unknown>) =>
            schema.safeParse({
              journeyId: 'journey',
              expectedRevision: '1',
              idempotencyKey: 'discovery-validation',
              commands: [command]
            }).success
          expect(
            accepts({
              type: 'typography_set',
              blockId: 'text',
              content: 'Updated'
            })
          ).toBe(true)
          for (const type of [
            'card_chat_set',
            'tracking_set',
            'menu_create',
            'menu_remove',
            'card_slug_set'
          ])
            expect(
              JSON.stringify(tool.inputSchema).includes(`"const":"${type}"`)
            ).toBe(context === 'enabled')
          for (const type of ['media_slot_set', 'media_slot_clear']) {
            const command = (target: Record<string, unknown>) => ({
              type,
              target,
              ...(type === 'media_slot_set'
                ? {
                    media: {
                      kind: 'image',
                      source: {
                        source: 'upload',
                        jobId: '11111111-1111-4111-8111-111111111111'
                      }
                    }
                  }
                : {})
            })
            expect(accepts(command({ slot: 'logo' }))).toBe(
              context === 'enabled'
            )
            expect(accepts(command({ slot: 'social' }))).toBe(true)
            for (const slot of ['cover', 'poster', 'poll']) {
              expect(accepts(command({ slot, owner: { id: 'owner' } }))).toBe(
                true
              )
              expect(accepts(command({ slot }))).toBe(false)
            }
            expect(accepts(command({ slot: 'unknown' }))).toBe(false)
            expect(
              accepts(command({ slot: 'social', owner: { id: 'owner' } }))
            ).toBe(false)
          }
          expect(
            tool.description.includes('A Card slug is its Step website slug.')
          ).toBe(context === 'enabled')
          expect(tool.description.includes('logo')).toBe(context === 'enabled')
          expect(tool.description).toContain('cover/poster/poll/')
        },
        context === 'missing' ? undefined : async () => [...features]
      )
    }
  )
})

describe('initialization guidance', () => {
  it('advertises plain language summaries and raw tool data on request', async () => {
    const read = vi.fn<ReadSession['read']>()
    await withProtocol(read, async (_call, _listTools, initialization) => {
      const { instructions } = z
        .object({ result: z.object({ instructions: z.string() }) })
        .parse(initialization).result
      expect(instructions).toContain(
        'Summarize what you found or changed in plain language. Show raw tool data when the user asks for it.'
      )
    })
  })
})

describe('Admin review handoff', () => {
  it('omits private preview from discovery and rejects calls before dispatch', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: []
    })
    await withProtocol(read, async (call, listTools) => {
      const listing = await listTools()
      expect(JSON.stringify(listing).includes('journey_preview')).toBe(false)
      expect(JSON.stringify(listing)).not.toContain('private playback')
      read.mockClear()
      const input = { journeyId: 'journey', expectedRevision: '1' }
      expect(await call('journey_preview', input)).toMatchObject({
        error: { code: -32602, message: 'Unknown tool' }
      })
      expect(read).not.toHaveBeenCalled()
      expect(
        readRequest.safeParse({ tool: 'journey_preview', input }).success
      ).toBe(false)
    })
  })
})

describe('reorder guidance in tool discovery', () => {
  it('includes generated Submit buttons from a fresh card read in the complete sibling order', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: []
    })
    await withProtocol(read, async (_call, listTools) => {
      const listing = z
        .object({
          result: z.object({
            tools: z.array(
              z.object({ name: z.string(), description: z.string() })
            )
          })
        })
        .parse(await listTools())
      const description = listing.result.tools.find(
        ({ name }) => name === 'journey_edit'
      )!.description
      expect(description).toContain(
        'Reorder supplies the complete sibling set with each sibling exactly once; for Card blocks, use a fresh journey_read of the affected Card and include the generated Submit button ID when present; Step order sets the opener.'
      )
      expect(description).toContain(
        'poll_option_add/set/remove, multiselect_set, multiselect_option_add/set/remove and options_reorder edit complete option sets.'
      )
    })
  })
})

describe('poll option guidance in tool discovery', () => {
  it('advertises the creation and resulting-total cap once in the form guidance', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: []
    })
    await withProtocol(read, async (_call, listTools) => {
      const listing = z
        .object({
          result: z.object({
            tools: z.array(
              z.object({ name: z.string(), description: z.string() })
            )
          })
        })
        .parse(await listTools())
      const description = listing.result.tools.find(
        ({ name }) => name === 'journey_edit'
      )!.description
      const instruction =
        'Use at most 12 options when creating a poll. Add options only if the resulting total is at most 12.'
      expect(description.split(instruction)).toHaveLength(2)
      expect(description).toContain(
        'Form content kinds are poll, multiselect and response. ' + instruction
      )
    })
  })
})

describe('social preview authoring discovery', () => {
  it('discovers and dispatches explicit activity actions for planning and completion', async () => {
    const activityId = '11111111-1111-4111-8111-111111111111'
    const read = vi
      .fn<ReadSession['read']>()
      .mockImplementation(async (request) =>
        request.tool === 'journey_activity'
          ? {
              contractVersion: '1',
              kind: 'journey_activity',
              journeyId: 'journey',
              activityId,
              active: request.input.action !== 'finish',
              expiresAt:
                request.input.action === 'finish'
                  ? null
                  : '2026-12-04T00:30:00.000Z'
            }
          : { contractVersion: '1', journeys: [] }
      )
    await withProtocol(read, async (call, listTools) => {
      const listing = z
        .object({
          result: z.object({
            tools: z.array(
              z.object({ name: z.string(), description: z.string() })
            )
          })
        })
        .parse(await listTools())
      const activity = listing.result.tools.find(
        ({ name }) => name === 'journey_activity'
      )
      expect(activity?.description).toContain('planning without saving')
      expect(activity?.description).toContain('idle heartbeats')
      const edit = listing.result.tools.find(
        ({ name }) => name === 'journey_edit'
      )
      expect(edit?.description).toMatch(/^Call journey_activity start/)
      for (const reminder of [
        'substantive follow-up',
        'finish when done',
        'activity.activityId',
        'snapshot at commit',
        'replayed receipt does not mean activity is still live'
      ])
        expect(edit?.description).toContain(reminder)
      for (const action of ['start', 'renew', 'finish']) {
        const input = {
          journeyId: 'journey',
          activityId,
          action,
          idempotencyKey: '22222222-2222-4222-8222-222222222222'
        }
        const response = await call('journey_activity', input)
        expect(response).toMatchObject({
          result: {
            structuredContent: {
              kind: 'journey_activity',
              active: action !== 'finish'
            }
          }
        })
        expect(read).toHaveBeenLastCalledWith({
          tool: 'journey_activity',
          input
        })
      }
    })
  })

  it.each([false, true])(
    'returns historical edit receipts with optional activity, included: %s',
    async (includeActivity) => {
      const receipt = {
        contractVersion: '1',
        status: 'committed',
        kind: 'historical_receipt',
        operationId: '11111111-1111-4111-8111-111111111111',
        journeyId: 'journey',
        committedRevision: '2',
        adminLink: 'https://admin.example/journeys/journey',
        completedAt: '2026-12-04T00:00:00.000Z',
        historyId: null,
        changedFields: [],
        idMap: {},
        effectIds: [],
        warnings: [],
        ...(includeActivity
          ? {
              activity: {
                activityId: '22222222-2222-4222-8222-222222222222',
                expiresAt: '2026-12-04T00:30:00.000Z',
                observedAt: 'commit'
              }
            }
          : {})
      }
      expect(operationReceipt.parse(receipt)).toEqual(receipt)
      if (includeActivity) {
        expect(
          operationReceipt.safeParse({
            ...receipt,
            activity: { ...receipt.activity, expiresAt: 'invalid' }
          }).success
        ).toBe(false)
        expect(
          operationReceipt.safeParse({
            ...receipt,
            activity: { ...receipt.activity, activityId: 'invalid' }
          }).success
        ).toBe(false)
      }
      const read = vi
        .fn<ReadSession['read']>()
        .mockResolvedValue(operationReceipt.parse(receipt))
      await withProtocol(read, async (call) => {
        const response = await call('journey_edit', {
          journeyId: 'journey',
          expectedRevision: '1',
          idempotencyKey: 'controlled-edit-operation',
          commands: [
            { type: 'typography_set', blockId: 'text', content: 'Changed' }
          ]
        })
        expect(response).toMatchObject({
          result: { structuredContent: receipt }
        })
        expect(JSON.stringify(response)).toContain(
          'historical operation receipt'
        )
      })
    }
  )

  it.each([
    configuredMedia({ MCP_MEDIA_ENABLED: 'true' }),
    unavailableMedia('disabled')
  ])(
    'advertises fill-only-missing guidance with media $state',
    async (media) => {
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: media
      })
      await withProtocol(
        read,
        async (_call, listTools) => {
          const { tools } = z
            .object({
              result: z.object({
                tools: z.array(
                  z.object({ name: z.string(), description: z.string() })
                )
              })
            })
            .parse(await listTools()).result
          const description = tools.find(
            (tool) => tool.name === 'journey_edit'
          )!.description

          for (const instruction of [
            'When authoring or making a substantive content update',
            'journey_read with view: "settings" before saving',
            'settings.seoTitle, settings.seoDescription and settings.primaryImageBlockId',
            'not effectiveDisplayTitle or other derived display values',
            'Null or whitespace-only text is missing',
            'a null primaryImageBlockId means the social image is missing',
            'Derive concise, accurate copy from the current journey',
            '49 characters for seoTitle and 179 for seoDescription',
            'journey_social_set with only missing text fields',
            'Omit every existing value, including a partially completed preview',
            'A complete preview receives no social-preview writes',
            'same authoring batch when practical',
            'current permission and expectedRevision checks',
            'After a revision conflict, re-read current settings and recompute missing fields',
            'preserve concurrent human updates',
            'Leave a missing image empty if no suitable authorized image or advertised media command is available',
            'Never generate an image implicitly'
          ]) {
            expect(description).toContain(instruction)
          }
          if (media.sources) {
            expect(description).toContain('journey_media_search')
            expect(description).toContain('suitable already available image')
            expect(description).toContain('permitted by this connection')
            expect(description).toContain(
              'media_slot_set with target: {slot: "social"}'
            )
            expect(description).toContain(
              'only when settings.primaryImageBlockId is null'
            )
          } else {
            expect(description).not.toContain('media_slot_set')
            expect(description).not.toContain('journey_media_search')
          }
          expect(read).toHaveBeenCalledOnce()
          expect(read).toHaveBeenCalledWith({
            tool: 'journeys_list',
            input: { limit: 1 }
          })
        },
        async () => ['mediaLibrary']
      )
    }
  )
})

describe('language choice guidance in tool discovery', () => {
  const languages = [
    {
      languageId: 'regional-eg',
      name: 'Egyptian Arabic',
      bcp47: 'arz',
      iso3: 'arz'
    },
    {
      languageId: 'regional-ma',
      name: 'Moroccan Arabic',
      bcp47: 'ary',
      iso3: 'ary'
    },
    {
      languageId: 'standard',
      name: 'Modern Standard Arabic',
      bcp47: 'arb',
      iso3: 'arb'
    }
  ]

  it.each([
    {
      requestedLanguage: 'Modern Standard Arabic',
      instruction:
        'Select a clear exact name or code match directly, even when it appears below regional variants',
      example: 'Modern Standard Arabic'
    },
    {
      requestedLanguage: 'Arabic',
      instruction:
        'If several results could satisfy the request, show the relevant names, IDs and codes and ask the user to choose before changing the language',
      example: 'Arabic can refer to Modern Standard Arabic or regional variants'
    }
  ])(
    'publishes guidance for $requestedLanguage and preserves catalog order',
    async ({ instruction, example }) => {
      const query = 'Arabic'
      const read = vi
        .fn<ReadSession['read']>()
        .mockImplementation(async (request) =>
          request.tool === 'journey_media_search'
            ? {
                contractVersion: '1',
                kind: 'media_sources',
                journeyId: 'journey',
                items: languages,
                nextCursor: null
              }
            : {
                contractVersion: '1',
                journeys: [],
                mediaAvailability: configuredMedia({
                  MCP_MEDIA_ENABLED: 'true'
                })
              }
        )

      await withProtocol(read, async (call, listTools) => {
        const { tools } = z
          .object({
            result: z.object({
              tools: z.array(
                z.object({ name: z.string(), description: z.string() })
              )
            })
          })
          .parse(await listTools()).result
        const description = tools.find(
          ({ name }) => name === 'journey_edit'
        )!.description
        expect(description).toContain(instruction)
        expect(description).toContain(example)
        expect(description).toContain(
          'settings.languageId and settings.languageName'
        )
        expect(description).toContain('same batch as the translated content')
        expect(description).toContain('journey_details_set.languageId')
        expect(description).toContain(
          'preserve the language on unrelated edits'
        )

        const response = await call('journey_media_search', {
          journeyId: 'journey',
          source: 'languages',
          query
        })
        expect(response).toMatchObject({
          result: {
            structuredContent: {
              items: [
                { languageId: 'regional-eg' },
                { languageId: 'regional-ma' },
                { languageId: 'standard', name: 'Modern Standard Arabic' }
              ]
            }
          }
        })
        expect(read).toHaveBeenLastCalledWith({
          tool: 'journey_media_search',
          input: { journeyId: 'journey', source: 'languages', query, limit: 20 }
        })
      })
    }
  )
})

describe('media placement guidance in tool discovery', () => {
  it.each([
    configuredMedia({ MCP_MEDIA_ENABLED: 'true' }),
    configuredMedia({
      MCP_MEDIA_ENABLED: 'true',
      MCP_IMAGE_UPLOADS_ENABLED: 'true',
      MCP_IMAGE_GENERATION_ENABLED: 'true'
    }),
    unavailableMedia('disabled'),
    unavailableMedia('unavailable')
  ])('advertises supported placements when media is $state', async (media) => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: [],
      mediaAvailability: media
    })
    await withProtocol(
      read,
      async (_call, listTools) => {
        const tools = z
          .object({
            result: z.object({
              tools: z.array(
                z.object({ name: z.string(), description: z.string() })
              )
            })
          })
          .parse(await listTools()).result.tools
        expect(read).toHaveBeenCalledWith({
          tool: 'journeys_list',
          input: { limit: 1 }
        })
        const description = tools.find(
          (tool) => tool.name === 'journey_edit'
        )!.description
        expect(description).toContain(
          'When creating, editing or rebuilding, never add, move or convert a Card so that video opens the journey unless the user explicitly asks to open with video'
        )
        expect(description).toContain(
          'For all video content, embed a matching internal catalog video or another supported playable source. If none can be attached, explain the blocker and get explicit approval before adding an external video button.'
        )
        expect(description).toContain('journey_details_set.languageId')
        if (!media.sources) {
          expect(description).not.toContain('Media placement:')
          expect(description).not.toContain('approved-image-id')
          expect(description).not.toContain('Placement examples')
          expect(description).not.toContain('```json')
          expect(description).not.toContain('journey_media_search')
          return
        }
        for (const guidance of [
          'When planning a new non-video Card, including a question, choice or ending, look for a relevant existing image using journey_media_search',
          'Use a suitable authorized image as the Card cover by default, even when the user does not mention images',
          'a single Card or new Cards across a whole journey',
          'Estimate the full Card height on mobile, including copy, spacing, navigation and controls',
          'Use Contained for a recognizable cover up to about one mobile screen, Expanded for a blurred backdrop on taller cards up to about two screens, and a plain background beyond that',
          'Contained uses fullscreen: false and Expanded uses fullscreen: true',
          'Use plain if no suitable image keeps the content readable',
          'Both cover layouts use the Card cover slot through media_slot_set',
          'text and controls readable at narrow and wide widths',
          'Card layout, not a per-image object-fit switch',
          'both can crop the cover',
          'Honor explicit choices and preserve existing covers and layouts during unrelated edits',
          'Use a standalone image when a cover would blur or crop details viewers need to see, such as a face or diagram',
          'useful alt text',
          'social-share image',
          'video poster',
          'Card cover video for short ambient motion',
          'Supported cover playback requires Contained with Card fullscreen: false',
          'If the user explicitly chose Expanded, explain that background video requires Contained and ask before changing the layout',
          'When choosing the design yourself, select Contained and attach the video cover together in one journey_edit batch',
          'autoplay: true and muted: true',
          'subtitleLanguageId: null and showGeneratedSubtitles: false',
          'without sound or waiting for video completion',
          'standalone video the only foreground content on its Card in either Expanded or Contained layout',
          'Prefer a new video-only Card before or after the related content',
          'unless the user wants to replace the existing Card',
          'clear its other foreground blocks in the same save',
          'step_default_set to connect its Step to the intended next Step',
          'defaults playback-end navigation to that successor when no action is set',
          'An explicit action_set, including a clear, takes precedence',
          'Preserve existing explicit end actions'
        ])
          expect(description).toContain(guidance)
        const searchDescription = tools.find(
          (tool) => tool.name === 'journey_media_search'
        )!.description
        expect(searchDescription).toContain(
          'Resolve Jesus Film Watch links with source: "internal" and watchUrl for the exact video and language'
        )
        expect(searchDescription).toContain('watchUrl')
        expect(searchDescription).toContain(
          'query for Journey language names and codes'
        )
        expect(description).not.toContain(
          'Prefer a Contained image cover on a new Card'
        )
        expect(description).not.toContain('text is the main focus')
        expect(description).not.toContain('Before placing an image')
        expect(description).not.toContain(
          'Use approximate content height as the single default for new Cards'
        )
        if (media.imageGeneration) {
          expect(description).toContain(
            'Generate only when explicitly requested with journey_media_start'
          )
          const generationDescription = tools.find(
            (tool) => tool.name === 'journey_media_start'
          )!.description
          expect(generationDescription).toContain(
            'Generate ONLY when the user requests generation or accepts a generation suggestion'
          )
          expect(generationDescription).toContain(
            'Ordinary text/layout editing, selecting existing media, and an unaccepted suggestion MUST NOT call image_generation'
          )
        }
        for (const example of [
          'Contained cover for up to one mobile screen',
          'Expanded cover for one to two mobile screens, with a blurred image behind the content:',
          'Plain background for over two mobile screens',
          'no cover write is needed'
        ])
          expect(description).toContain(example)

        const examples = [...description.matchAll(/```json\n(.*?)\n```/gs)].map(
          (match) =>
            editInput.parse({
              journeyId: 'controlled-journey',
              expectedRevision: '1',
              idempotencyKey: 'controlled-example-key',
              commands: JSON.parse(match[1])
            }).commands
        )
        expect(examples).toHaveLength(6)
        expect(examples[0]).toEqual([
          { type: 'card_set', blockId: 'contained-card-id', fullscreen: false },
          {
            type: 'media_slot_set',
            target: { slot: 'cover', owner: { id: 'contained-card-id' } },
            media: {
              kind: 'image',
              source: { source: 'library', id: 'approved-image-id' }
            }
          }
        ])
        expect(examples[1]).toEqual([
          { type: 'card_set', blockId: 'expanded-card-id', fullscreen: true },
          {
            ...examples[0][1],
            target: { slot: 'cover', owner: { id: 'expanded-card-id' } }
          }
        ])
        expect(examples[2]).toEqual([
          {
            type: 'card_set',
            blockId: 'plain-card-id',
            backgroundColor: '#ffffff'
          }
        ])
        expect(examples[3]).toContainEqual({
          type: 'image_set',
          block: { id: 'image-block-id' },
          source: { source: 'library', id: 'approved-image-id' },
          alt: 'Diagram of the four laws, numbered in reading order'
        })
        expect(examples[4]).toEqual([
          { type: 'card_set', blockId: 'ambient-card-id', fullscreen: false },
          {
            type: 'media_slot_set',
            target: { slot: 'cover', owner: { id: 'ambient-card-id' } },
            media: {
              kind: 'video',
              source: {
                source: 'internal',
                videoId: 'clip-id',
                languageId: '529'
              },
              settings: {
                autoplay: true,
                muted: true,
                subtitleLanguageId: null,
                showGeneratedSubtitles: false
              }
            }
          }
        ])
        expect(examples[5]).toEqual([
          { type: 'card_set', blockId: 'watch-card-id', fullscreen: true },
          {
            type: 'video_source_set',
            block: { id: 'video-block-id' },
            source: {
              source: 'internal',
              videoId: 'clip-id',
              languageId: '529'
            }
          },
          {
            type: 'step_default_set',
            step: { id: 'watch-step-id' },
            destination: { id: 'next-step-id' }
          }
        ])
      },
      async () => ['mediaLibrary']
    )
  })
})

describe('media allocation conflict results', () => {
  const kinds = ['image_upload', 'video_upload', 'image_generation'] as const
  const startInput = (kind: (typeof kinds)[number]) => ({
    journeyId: 'journey',
    idempotencyKey: 'shared-key',
    kind,
    ...(kind === 'image_generation'
      ? { prompt: 'A synthetic landscape' }
      : {
          file: {
            name: kind === 'image_upload' ? 'one.png' : 'one.mp4',
            mime: kind === 'image_upload' ? 'image/png' : 'video/mp4',
            size: 100,
            sha256: 'a'.repeat(64)
          }
        })
  })
  const cases = kinds.flatMap((kind) => {
    const original = startInput(kind)
    return [
      ...kinds
        .filter((other) => other !== kind)
        .map((other) => ({
          label: `${kind} to ${other}`,
          original,
          changed: startInput(other)
        })),
      {
        label: `${kind} with changed payload`,
        original,
        changed: {
          ...original,
          ...('file' in original
            ? { file: { ...original.file, sha256: 'b'.repeat(64) } }
            : { prompt: 'A different synthetic landscape' })
        }
      },
      {
        label: `${kind} with another authorized journey`,
        original,
        changed: { ...original, journeyId: 'another-authorized-journey' }
      }
    ]
  })

  it.each(cases)(
    'returns the typed conflict at tools/call for $label and preserves the exact retry',
    async ({ original, changed }) => {
      const allocation = {
        contractVersion: '1' as const,
        kind:
          original.kind === 'image_generation'
            ? 'media_sources'
            : 'media_upload',
        journeyId: original.journeyId,
        jobId: '11111111-1111-4111-8111-111111111111',
        state:
          original.kind === 'image_generation' ? 'queued' : 'provider_allocated'
      }
      const failure = {
        contractVersion: '1' as const,
        kind: 'read_failure',
        code: 'IDEMPOTENCY_KEY_REUSED'
      }
      const read = vi
        .fn<ReadSession['read']>()
        .mockResolvedValueOnce(allocation)
        .mockResolvedValueOnce(failure)
        .mockResolvedValueOnce(allocation)
      await withProtocol(read, async (call) => {
        const first = await call('journey_media_start', original)
        const conflict = await call('journey_media_start', changed)
        expect(conflict).toMatchObject({
          result: {
            isError: true,
            content: [{ type: 'text', text: 'IDEMPOTENCY_KEY_REUSED' }],
            structuredContent: failure
          }
        })
        const retried = await call('journey_media_start', original)
        const result = z.object({ result: z.unknown() })
        expect(result.parse(retried).result).toEqual(result.parse(first).result)
        expect(read.mock.calls.map(([request]) => request)).toEqual(
          [original, changed, original].map((input) =>
            readRequest.parse({
              tool: 'journey_media_start',
              input
            })
          )
        )
      })
    }
  )

  it.each(['start key', 'another cancellation key'])(
    'returns a typed cancellation conflict for a reused %s at tools/call',
    async (collision) => {
      const jobId = '11111111-1111-4111-8111-111111111111'
      const original =
        collision === 'start key'
          ? readRequest.parse({
              tool: 'journey_media_start',
              input: startInput('image_generation')
            })
          : readRequest.parse({
              tool: 'journey_media_cancel',
              input: {
                journeyId: 'journey',
                jobId,
                idempotencyKey: 'shared-key'
              }
            })
      const changed = {
        tool: 'journey_media_cancel' as const,
        input: {
          journeyId: 'journey',
          jobId:
            collision === 'start key'
              ? jobId
              : '22222222-2222-4222-8222-222222222222',
          idempotencyKey: 'shared-key'
        }
      }
      const failure = {
        contractVersion: '1' as const,
        kind: 'read_failure',
        code: 'IDEMPOTENCY_KEY_REUSED'
      }
      const read = vi
        .fn<ReadSession['read']>()
        .mockResolvedValueOnce({
          contractVersion: '1',
          kind: 'media_job',
          jobId
        })
        .mockResolvedValue(failure)
      await withProtocol(read, async (call) => {
        await call(original.tool, original.input)
        for (let retry = 0; retry < 2; retry++)
          expect(await call(changed.tool, changed.input)).toMatchObject({
            result: {
              isError: true,
              content: [{ type: 'text', text: 'IDEMPOTENCY_KEY_REUSED' }],
              structuredContent: failure
            }
          })
        expect(read.mock.calls.map(([request]) => request)).toEqual([
          original,
          changed,
          changed
        ])
      })
    }
  )

  it('preserves exact cancellation replay and denies a revoked grant at tools/call', async () => {
    const input = {
      journeyId: 'journey',
      jobId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: 'cancel'
    }
    const cancellation = {
      contractVersion: '1' as const,
      kind: 'media_job',
      jobId: input.jobId,
      state: 'cancel_requested',
      cancellation: {
        state: 'cancel_requested',
        completedAt: '2026-12-02T00:00:00.000Z'
      }
    }
    const conflict = {
      contractVersion: '1' as const,
      kind: 'read_failure',
      code: 'IDEMPOTENCY_KEY_REUSED'
    }
    const read = vi
      .fn<ReadSession['read']>()
      .mockResolvedValueOnce(cancellation)
      .mockResolvedValueOnce(cancellation)
      .mockResolvedValueOnce(conflict)
      .mockRejectedValue(new Error('ACCESS_DENIED_OR_NOT_FOUND'))
    await withProtocol(read, async (call) => {
      const first = await call('journey_media_cancel', input)
      const replay = await call('journey_media_cancel', input)
      const result = z.object({ result: z.unknown() })
      expect(result.parse(first).result).toEqual(result.parse(replay).result)
      expect(first).toMatchObject({
        result: { structuredContent: cancellation }
      })
      const changed = { ...input, idempotencyKey: 'generation-key' }
      expect(await call('journey_media_cancel', changed)).toMatchObject({
        result: { isError: true, structuredContent: conflict }
      })
      const denied = await call('journey_media_cancel', changed)
      expect(denied).toMatchObject({
        result: {
          isError: true,
          structuredContent: { code: 'ACCESS_DENIED_OR_NOT_FOUND' }
        }
      })
      expect(JSON.stringify(denied)).not.toContain(input.jobId)
      expect(JSON.stringify(denied)).not.toContain('IDEMPOTENCY_KEY_REUSED')
      expect(JSON.stringify(denied)).not.toContain('completedAt')
      expect(read.mock.calls.map(([request]) => request)).toEqual(
        [input, input, changed, changed].map((input) => ({
          tool: 'journey_media_cancel',
          input
        }))
      )
    })
  })

  it.each(
    [
      'IDEMPOTENCY_KEY_REUSED',
      'LIMIT_EXCEEDED',
      'ACCESS_DENIED_OR_NOT_FOUND'
    ].flatMap((code) =>
      ['journey_media_start', 'journey_media_cancel'].map((tool) => ({
        code,
        tool
      }))
    )
  )(
    'masks the unverified $code exception for $tool at tools/call',
    async ({ code, tool }) => {
      const read = vi
        .fn<ReadSession['read']>()
        .mockRejectedValue(new Error(code))
      await withProtocol(read, async (call) => {
        expect(
          await call(
            tool,
            tool === 'journey_media_start'
              ? startInput('image_upload')
              : {
                  journeyId: 'journey',
                  jobId: '11111111-1111-4111-8111-111111111111',
                  idempotencyKey: 'cancel'
                }
          )
        ).toMatchObject({
          result: {
            isError: true,
            structuredContent: { code: 'ACCESS_DENIED_OR_NOT_FOUND' }
          }
        })
      })
    }
  )
})

describe('file quota protocol', () => {
  it.each(['image_upload', 'video_upload'])(
    'describes shared file capacity for %s',
    async (kind) => {
      const failure = {
        contractVersion: '1' as const,
        kind: 'read_failure',
        code: 'LIMIT_EXCEEDED'
      }
      await withProtocol(
        vi.fn<ReadSession['read']>().mockResolvedValue(failure),
        async (call) => {
          const response = await call('journey_media_start', {
            journeyId: 'journey',
            kind,
            idempotencyKey: 'file-quota',
            file: {
              name: kind === 'image_upload' ? 'one.png' : 'one.mp4',
              mime: kind === 'image_upload' ? 'image/png' : 'video/mp4',
              size: 100,
              sha256: 'a'.repeat(64)
            }
          })
          expect(response).toMatchObject({
            result: {
              isError: true,
              structuredContent: failure,
              content: [
                {
                  type: 'text',
                  text: expect.stringMatching(
                    /LIMIT_EXCEEDED:.*two active.*Wait/
                  )
                }
              ]
            }
          })
          expect(JSON.stringify(response)).not.toContain('ten dispatches')
        }
      )
    }
  )
})

describe('generation quota protocol', () => {
  it('returns an authorized quota denial with waiting guidance at tools/call', async () => {
    const failure = {
      contractVersion: '1' as const,
      kind: 'read_failure',
      code: 'LIMIT_EXCEEDED'
    }
    const read = vi.fn<ReadSession['read']>().mockResolvedValue(failure)
    await withProtocol(read, async (call) => {
      expect(
        await call('journey_media_start', {
          journeyId: 'journey',
          kind: 'image_generation',
          prompt: 'A synthetic landscape',
          idempotencyKey: 'quota'
        })
      ).toMatchObject({
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text: expect.stringMatching(
                /LIMIT_EXCEEDED:.*generation.*[Ww]ait/
              )
            }
          ],
          structuredContent: failure
        }
      })
    })
  })
})

describe('media start input contract', () => {
  const image = {
    name: 'image.png',
    mime: 'image/png',
    size: 10_000_000,
    sha256: 'a'.repeat(64)
  }
  const video = {
    name: 'video.mp4',
    mime: 'video/mp4',
    size: 1_000_000_000,
    sha256: 'b'.repeat(64)
  }

  it.each([
    ['missing image file', { kind: 'image_upload' }, false],
    ['missing video file', { kind: 'video_upload' }, false],
    ['valid image', { kind: 'image_upload', file: image }, true],
    ['valid video', { kind: 'video_upload', file: video }, true],
    ...['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic', 'heif'].flatMap(
      (extension): Array<[string, Record<string, unknown>, boolean]> =>
        [extension, extension.toUpperCase()].map((suffix) => [
          `Admin image filename ${suffix} with image/png MIME`,
          { kind: 'image_upload', file: { ...image, name: `image.${suffix}` } },
          true
        ])
    ),
    ...['mp4', 'mov', 'MP4', 'MOV'].flatMap(
      (extension): Array<[string, Record<string, unknown>, boolean]> => [
        [
          `video filename ${extension} for image`,
          {
            kind: 'image_upload',
            file: { ...image, name: `clip.${extension}` }
          },
          false
        ],
        ...(['video/mp4', 'video/quicktime'] as const).map(
          (mime): [string, Record<string, unknown>, boolean] => [
            `video filename ${extension} with ${mime}`,
            {
              kind: 'video_upload',
              file: { ...video, name: `clip.${extension}`, mime }
            },
            extension.toLowerCase() === (mime === 'video/mp4' ? 'mp4' : 'mov')
          ]
        )
      ]
    ),
    ...[
      'clip.png',
      'clip.txt',
      '../clip.png',
      'clip\\name.png',
      'clip\n.png'
    ].map((name): [string, Record<string, unknown>, boolean] => [
      `invalid video filename ${JSON.stringify(name)}`,
      { kind: 'video_upload', file: { ...video, name } },
      false
    ]),
    ['video manifest for image', { kind: 'image_upload', file: video }, false],
    ['image manifest for video', { kind: 'video_upload', file: image }, false],
    [
      'oversized image',
      { kind: 'image_upload', file: { ...image, size: 10_000_001 } },
      false
    ],
    [
      'generation without a file',
      { kind: 'image_generation', prompt: 'A quiet garden' },
      true
    ],
    [
      'generation with a file',
      { kind: 'image_generation', prompt: 'A quiet garden', file: image },
      false
    ]
  ] satisfies Array<[string, Record<string, unknown>, boolean]>)(
    'agrees between discovery and parsing for %s',
    async (_label, fields, valid) => {
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        journeys: [],
        mediaAvailability: configuredMedia({
          MCP_MEDIA_ENABLED: 'true',
          MCP_IMAGE_UPLOADS_ENABLED: 'true',
          MCP_VIDEO_UPLOADS_ENABLED: 'true',
          MCP_IMAGE_GENERATION_ENABLED: 'true'
        })
      })
      await withProtocol(read, async (call, listTools) => {
        const tools = z
          .object({
            result: z.object({
              tools: z.array(
                z.object({
                  name: z.string(),
                  inputSchema: z.record(z.string(), z.unknown())
                })
              )
            })
          })
          .parse(await listTools()).result.tools
        const schema = tools.find(
          ({ name }) => name === 'journey_media_start'
        )!.inputSchema
        const validate = new AjvJsonSchemaValidator().getValidator(schema)
        const input = {
          journeyId: 'journey',
          idempotencyKey: 'upload',
          ...fields
        }
        expect(validate(input).valid).toBe(valid)
        expect(
          readRequest.safeParse({ tool: 'journey_media_start', input }).success
        ).toBe(valid)
        read.mockClear()
        const response = await call('journey_media_start', input)
        if (valid) {
          expect(response).toMatchObject({
            result: { structuredContent: { contractVersion: '1' } }
          })
          expect(read).toHaveBeenCalledWith({
            tool: 'journey_media_start',
            input
          })
          return
        }
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          'VALIDATION_FAILED'
        )
        expect(read).not.toHaveBeenCalled()
      })
    }
  )
})

describe('media status protocol forwarding', () => {
  it.each([{}, { kind: 'image_upload' }, { kind: 'video_upload' }])(
    'returns the owner dependency error for status %j without corrective field rules',
    async (fields) => {
      const read = vi
        .fn<ReadSession['read']>()
        .mockRejectedValue(new Error('DEPENDENCY_UNAVAILABLE'))
      const input = {
        journeyId: 'journey',
        jobId: '11111111-1111-4111-8111-111111111111',
        ...fields
      }
      await withProtocol(read, async (call) => {
        const response = await call('journey_media_status', input)
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          'DEPENDENCY_UNAVAILABLE'
        )
        expect(JSON.stringify(response)).not.toContain('fieldRules')
        expect(read).toHaveBeenCalledExactlyOnceWith({
          tool: 'journey_media_status',
          input
        })
      })
    }
  )

  it.each([
    ['image-only', true, false, false],
    ['uploads-only', true, true, false],
    ['all media', true, true, true]
  ] as const)(
    'uses the owner status capability snapshot in validation rules for %s',
    async (_label, imageUploads, videoUploads, imageGeneration) => {
      const mediaStatusAvailability = configuredMedia({
        MCP_MEDIA_ENABLED: 'true',
        MCP_IMAGE_UPLOADS_ENABLED: String(imageUploads),
        MCP_VIDEO_UPLOADS_ENABLED: String(videoUploads),
        MCP_IMAGE_GENERATION_ENABLED: String(imageGeneration)
      })
      const read = vi.fn<ReadSession['read']>().mockImplementation(async () => {
        await boundedJson(
          Response.json(
            { error: 'VALIDATION_FAILED', mediaStatusAvailability },
            { status: 403 }
          )
        )
        throw new Error('Expected owner validation rejection')
      })
      const input = {
        journeyId: 'journey',
        jobId: '11111111-1111-4111-8111-111111111111',
        ...(imageGeneration ? { kind: 'image_upload', resume: true } : {})
      }
      await withProtocol(read, async (call) => {
        const response = await call('journey_media_status', input)
        const failure = z
          .object({
            result: z.object({
              isError: z.literal(true),
              structuredContent: z.object({
                contractVersion: z.literal('1'),
                code: z.literal('VALIDATION_FAILED'),
                fieldRules: z.record(z.string(), z.unknown())
              })
            })
          })
          .parse(response).result.structuredContent
        expect(failure.fieldRules).toEqual(
          z.toJSONSchema(mediaStatusInput(mediaStatusAvailability), {
            io: 'input'
          })
        )
        const validate = new AjvJsonSchemaValidator().getValidator(
          failure.fieldRules
        )
        expect(validate(input).valid).toBe(false)
        expect(
          validate({
            journeyId: input.journeyId,
            jobId: input.jobId,
            kind: 'image_upload'
          }).valid
        ).toBe(true)
        expect(
          validate({
            journeyId: input.journeyId,
            jobId: input.jobId,
            kind: 'video_upload'
          }).valid
        ).toBe(videoUploads)
        expect(
          validate({
            journeyId: input.journeyId,
            jobId: input.jobId,
            resume: true
          }).valid
        ).toBe(imageGeneration)
        expect(read).toHaveBeenCalledExactlyOnceWith({
          tool: 'journey_media_status',
          input
        })
      })
    }
  )

  it.each([
    {},
    { resume: true },
    { resume: false },
    { kind: 'image_upload' },
    { kind: 'video_upload' }
  ])(
    'forwards status %j without adding a discovery release',
    async (fields) => {
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        state: 'processing'
      })
      const input = {
        journeyId: 'journey',
        jobId: '11111111-1111-4111-8111-111111111111',
        ...fields
      }
      await withProtocol(read, async (call) => {
        expect(await call('journey_media_status', input)).toMatchObject({
          result: { structuredContent: { state: 'processing' } }
        })
        expect(read).toHaveBeenCalledExactlyOnceWith({
          tool: 'journey_media_status',
          input
        })
      })
    }
  )
})

describe('image transfer failure reporting protocol', () => {
  it('forwards only the validated allocation identity and HTTP 415 as an edit operation', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      state: 'failed',
      failure: {
        reason: 'UNSUPPORTED_IMAGE',
        httpStatus: 415,
        message: 'Cloudflare rejected the file as an unsupported image (415).'
      }
    })
    const input = {
      journeyId: 'journey',
      jobId: 'mcp-11111111-1111-4111-8111-111111111111',
      httpStatus: 415
    }
    await withProtocol(read, async (call) => {
      expect(await call('journey_media_report_failure', input)).toMatchObject({
        result: {
          structuredContent: {
            state: 'failed',
            failure: { reason: 'UNSUPPORTED_IMAGE' }
          }
        }
      })
      expect(read).toHaveBeenCalledWith({
        tool: 'journey_media_report_failure',
        input
      })
      read.mockClear()
      for (const invalid of [
        { ...input, httpStatus: 500 },
        { ...input, kind: 'video_upload' },
        { ...input, message: 'raw-provider-response' }
      ]) {
        expect(
          await call('journey_media_report_failure', invalid)
        ).toMatchObject({
          result: {
            isError: true,
            structuredContent: { code: 'VALIDATION_FAILED' }
          }
        })
      }
      expect(read).not.toHaveBeenCalled()
    })
    const report = readRequest.parse({
      tool: 'journey_media_report_failure',
      input
    })
    expect(() =>
      assertDynamicRequest({ ...dynamicPolicy, mode: 'view' }, report)
    ).toThrow()
    expect(() =>
      assertDynamicRequest({ ...dynamicPolicy, mode: 'edit' }, report)
    ).not.toThrow()
    expect(
      isContentWrite(
        readRequest.parse({ tool: 'journey_media_report_failure', input }).tool
      )
    ).toBe(true)
  })
})

describe('protocol input validation and denial projection', () => {
  it.each(['phone', 'sms'] as const)(
    'rejects invalid %s destinations before invoking the owner',
    async (kind) => {
      const read = vi.fn<ReadSession['read']>()
      await withProtocol(read, async (call) => {
        for (const destination of [
          { phone: '+1555555555555555', countryCode: 'US' },
          { phone: '+15555555555', countryCode: 'ZZ' }
        ]) {
          const response = await call('journey_edit', {
            journeyId: 'journey',
            expectedRevision: '1',
            idempotencyKey: 'invalid-phone-destination',
            commands: [
              {
                type: 'action_set',
                block: { id: 'button' },
                action: { kind, ...destination }
              }
            ]
          })
          expect(
            toolFailure.parse(response).result.structuredContent.code
          ).toBe('VALIDATION_FAILED')
          expect(read).not.toHaveBeenCalled()
        }
      })
    }
  )

  it.each([
    { limit: 0 },
    { query: 'private-input-sentinel', unexpected: true }
  ])(
    'rejects invalid list arguments before invoking the reader: %j',
    async (input) => {
      const read = vi.fn<ReadSession['read']>()
      await withProtocol(read, async (call) => {
        const response = await call('journeys_list', input)
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          'VALIDATION_FAILED'
        )
        expect(read).not.toHaveBeenCalled()
        expect(JSON.stringify(response)).not.toContain('private-input-sentinel')
      })
    }
  )

  it('rejects oversized valid edit input before invoking the reader without echoing content', async () => {
    const read = vi.fn<ReadSession['read']>()
    await withProtocol(read, async (call) => {
      const response = await call('journey_edit', {
        journeyId: 'controlled-journey',
        expectedRevision: '1',
        idempotencyKey: 'controlled-operation-key',
        commands: [
          {
            type: 'typography_set',
            blockId: 'controlled-block',
            content: 'private-input-sentinel'.padEnd(maxToolInputBytes, 'x')
          }
        ]
      })
      expect(toolFailure.parse(response).result.structuredContent.code).toBe(
        'LIMIT_EXCEEDED'
      )
      expect(read).not.toHaveBeenCalled()
      expect(JSON.stringify(response)).not.toContain('private-input-sentinel')
    })
  })

  it.each([
    ['ACCESS_DENIED_OR_NOT_FOUND', 'ACCESS_DENIED_OR_NOT_FOUND'],
    ['RESULT_EXPIRED', 'ACCESS_DENIED_OR_NOT_FOUND'],
    ['private-backend-sentinel', 'DEPENDENCY_UNAVAILABLE']
  ])(
    'maps reader failure %s to the safe code %s',
    async (failure, expected) => {
      const read = vi
        .fn<ReadSession['read']>()
        .mockRejectedValue(new Error(failure))
      await withProtocol(read, async (call) => {
        const response = await call('journeys_list', {})
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          expected
        )
        expect(read).toHaveBeenCalledOnce()
        expect(JSON.stringify(response)).not.toContain(
          'private-backend-sentinel'
        )
        if (failure === 'RESULT_EXPIRED')
          expect(JSON.stringify(response)).not.toContain(failure)
      })
    }
  )
})

describe('stale edit recovery guidance', () => {
  it.each(['journey_edit', 'journey_undo', 'journey_redo'])(
    'guides a confirmed %s conflict through a fresh read and validation before retrying',
    async (tool) => {
      const failure = {
        contractVersion: '1' as const,
        kind: 'operation_failure' as const,
        code: 'REVISION_CONFLICT' as const
      }
      const read = vi.fn<ReadSession['read']>().mockResolvedValue(failure)
      await withProtocol(read, async (call) => {
        const response = await call(tool, {
          journeyId: 'journey',
          expectedRevision: '1',
          idempotencyKey: 'controlled-stale-edit',
          ...(tool === 'journey_edit'
            ? {
                commands: [
                  {
                    type: 'typography_set',
                    blockId: 'text',
                    content: 'Changed'
                  }
                ]
              }
            : { entryId: '11111111-1111-4111-8111-111111111111' })
        })
        expect(response).toMatchObject({
          result: { isError: true, structuredContent: failure }
        })
        const message = JSON.stringify(response)
        for (const instruction of [
          'confirmed rejection',
          'journey_read',
          'affected content',
          'planned operation still applies',
          'fresh expectedRevision',
          'new idempotencyKey',
          'preserve human changes'
        ])
          expect(message).toContain(instruction)
        if (tool !== 'journey_edit') {
          expect(message).toContain('journey_history')
          expect(message).toContain('same entryId')
          expect(message).toContain('eligible under current authorization')
        }
        expect(read).toHaveBeenCalledOnce()
      })
    }
  )

  it('advertises distinct confirmed-conflict and uncertain-outcome recovery for edits and history', async () => {
    const read = vi.fn<ReadSession['read']>().mockResolvedValue({
      contractVersion: '1',
      journeys: []
    })
    await withProtocol(read, async (_call, listTools) => {
      const { tools } = z
        .object({
          result: z.object({
            tools: z.array(
              z.object({ name: z.string(), description: z.string() })
            )
          })
        })
        .parse(await listTools()).result
      for (const name of ['journey_edit', 'journey_undo', 'journey_redo']) {
        const description = tools.find(
          (tool) => tool.name === name
        )!.description
        for (const instruction of [
          'confirmed rejection',
          'planned operation still applies',
          'fresh expectedRevision',
          'new idempotencyKey',
          'unconfirmed',
          'exact idempotencyKey and payload, including the old expectedRevision'
        ])
          expect(description).toContain(instruction)
        if (name !== 'journey_edit') {
          expect(description).toContain('same entryId')
          expect(description).toContain('eligible under current authorization')
        }
      }
    })
  })

  it.each(['journey_undo', 'journey_redo'])(
    'explains a %s history conflict without inviting an overwrite',
    async (tool) => {
      const read = vi.fn<ReadSession['read']>().mockResolvedValue({
        contractVersion: '1',
        kind: 'operation_failure',
        code: 'HISTORY_CONFLICT'
      })
      await withProtocol(read, async (call) => {
        const response = await call(tool, {
          journeyId: 'journey',
          entryId: '11111111-1111-4111-8111-111111111111',
          expectedRevision: '3',
          idempotencyKey: 'controlled-history-conflict'
        })
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          'HISTORY_CONFLICT'
        )
        expect(JSON.stringify(response)).toContain('preserve human changes')
        expect(JSON.stringify(response)).toContain(
          'stop and explain the conflict'
        )
        expect(read).toHaveBeenCalledOnce()
      })
    }
  )

  it.each([
    'DEPENDENCY_UNAVAILABLE',
    'ACCESS_DENIED_OR_NOT_FOUND',
    'REVISION_CONFLICT'
  ])(
    'does not treat %s as a confirmed version rejection or retry editing',
    async (code) => {
      const read = vi
        .fn<ReadSession['read']>()
        .mockRejectedValue(new Error(code))
      await withProtocol(read, async (call) => {
        const response = await call('journey_edit', {
          journeyId: 'journey',
          expectedRevision: '1',
          idempotencyKey: 'controlled-uncertain-edit',
          commands: [
            { type: 'typography_set', blockId: 'text', content: 'Changed' }
          ]
        })
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          code === 'REVISION_CONFLICT' ? 'ACCESS_DENIED_OR_NOT_FOUND' : code
        )
        expect(JSON.stringify(response)).not.toContain('new idempotencyKey')
        expect(JSON.stringify(response)).not.toContain('confirmed rejection')
        if (code === 'ACCESS_DENIED_OR_NOT_FOUND')
          expect(JSON.stringify(response)).toContain('Do not retry editing')
        if (code === 'DEPENDENCY_UNAVAILABLE')
          expect(JSON.stringify(response)).toContain(
            'exact idempotencyKey and payload, including the old expectedRevision'
          )
        expect(read).toHaveBeenCalledOnce()
      })
    }
  )
})

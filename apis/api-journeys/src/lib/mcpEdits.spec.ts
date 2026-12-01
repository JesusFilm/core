import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import type { Prisma, PrismaClient } from '@core/prisma/journeys/client'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import { issueAuthoringDecision } from '@core/yoga/mcp/authoringContract'
import { type EditInput } from '@core/yoga/mcp/editContract'
import {
  type ReadRequest,
  fingerprint,
  internalSignature,
  postJson,
  readRequest,
  signEnvelope
} from '@core/yoga/mcp/readContract'

import { type JourneyEditHooks, createJourneyEditHandler } from './mcpEdits'
import { emptyBlock } from './mcpStructureState'

vi.mock('@core/yoga/mcp/readContract', async (original) => ({
  ...(await original<typeof import('@core/yoga/mcp/readContract')>()),
  postJson: vi.fn()
}))

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = {
  ...dynamicPolicy,
  issuer: 'https://auth.example',
  audience: 'https://gateway.example/mcp/reads',
  environment: 'local',
  publicKey: keys.publicKey.export({ format: 'jwk' }),
  internalSecret: 'synthetic-internal-secret-at-least-32',
  authorityUrl: 'https://auth.example',
  authoritySecret: 'synthetic-authority-secret-at-least-32',
  adminOrigin: 'https://admin.example',
  authoringUrl: 'https://mcp.example/internal/authoring/decision',
  editsEnabled: true
}
type Block = Prisma.BlockGetPayload<Record<string, never>>
type Operation = Prisma.McpEditOperationGetPayload<Record<string, never>>
type History = Prisma.McpEditHistoryGetPayload<Record<string, never>>

function resolved(value: unknown): never {
  return Promise.resolve(value) as never
}

function fixture(hooks: JourneyEditHooks = {}) {
  const db = mockDeep<PrismaClient>()
  const journey = {
    id: 'journey',
    menuStepBlockId: null,
    teamId: 'team',
    status: 'draft',
    aiEditingEnabled: true,
    template: false,
    templateSite: false,
    archivedAt: null,
    trashedAt: null,
    deletedAt: null,
    userJourneys: [],
    team: { userTeams: [{ userId: 'alice', role: 'member' }] }
  }
  const block = (
    id: string,
    typename: string,
    parentBlockId: string | null,
    parentOrder = 0
  ) =>
    ({
      ...emptyBlock(journey.id, typename, id),
      parentBlockId,
      parentOrder,
      content: id === 'text' ? 'Original' : null,
      settings: {},
      action: null
    }) as unknown as Block
  let blocks = [
    block('step', 'StepBlock', null),
    block('card', 'CardBlock', 'step'),
    block('text', 'TypographyBlock', 'card'),
    block('sibling', 'TypographyBlock', 'card', 1)
  ]
  let operations: Operation[] = []
  let history: History[] = []
  let revision = 1n
  db.journey.findUnique.mockImplementation(() => resolved(journey))
  db.journey.findFirst.mockResolvedValue(null)
  db.journeyProfile.findUnique.mockResolvedValue({
    acceptedTermsAt: new Date()
  } as never)
  db.journeyRevision.findUnique.mockImplementation(() => resolved({ revision }))
  db.$queryRaw.mockImplementation((strings) =>
    resolved(
      ('sql' in strings ? strings.sql : strings.join('')).includes(
        'clock_timestamp'
      )
        ? [{ time: new Date() }]
        : [journey]
    )
  )
  db.mcpEditExecution.findUniqueOrThrow.mockResolvedValue({
    status: 'prepared'
  } as never)
  db.mcpEditExecution.findMany.mockResolvedValue([])
  db.mcpEditNamespace.findUniqueOrThrow.mockResolvedValue({
    id: 'connection',
    actorId: 'alice',
    clientId: 'client',
    retiredAt: null
  } as never)
  db.block.count.mockResolvedValue(1)
  db.block.findUnique.mockImplementation((args) =>
    resolved(blocks.find((row) => row.id === args.where.id))
  )
  db.block.findMany.mockImplementation((args) =>
    resolved(
      blocks.filter(
        (row) =>
          (typeof args?.where?.parentBlockId !== 'string' ||
            row.parentBlockId === args.where.parentBlockId) &&
          (args?.where?.deletedAt !== null || row.deletedAt === null)
      )
    )
  )
  db.block.update.mockImplementation((args) => {
    const row = blocks.find((row) => row.id === args.where.id)!
    Object.assign(row, args.data)
    revision++
    return resolved(row)
  })
  db.block.create.mockImplementation((args) => {
    const row = {
      ...emptyBlock(
        'journey',
        String(args.data.typename),
        String(args.data.id)
      ),
      ...args.data,
      action: null
    } as unknown as Block
    blocks.push(row)
    revision++
    return resolved(row)
  })
  db.action.findMany.mockResolvedValue([])
  db.mcpEditOperation.findFirst.mockImplementation((args) =>
    resolved(
      operations.find(
        (row) =>
          row.id === args?.where?.id ||
          row.idempotencyKey === args?.where?.idempotencyKey
      )
    )
  )
  db.mcpEditOperation.create.mockImplementation((args) => {
    const row = args.data as unknown as Operation
    operations.push(row)
    return resolved(row)
  })
  db.mcpEditHistory.findMany.mockImplementation((args) => {
    const entries = history.filter(
      (row) =>
        args?.where?.historyGeneration === undefined ||
        row.historyGeneration === args.where.historyGeneration
    )
    return resolved(
      args?.skip ? [...entries].reverse().slice(args.skip) : entries
    )
  })
  db.mcpEditHistory.create.mockImplementation((args) => {
    const row = {
      ...args.data,
      ordinal: BigInt(history.length),
      undone: false
    } as unknown as History
    history.push(row)
    return resolved(row)
  })
  db.mcpEditHistory.update.mockImplementation((args) => {
    const row = history.find((row) => row.id === args.where.id)!
    Object.assign(row, args.data)
    return resolved(row)
  })
  db.mcpEditHistory.deleteMany.mockImplementation((args) => {
    const ids = args?.where?.id
    const selected =
      typeof ids === 'object' && Array.isArray(ids.in) ? ids.in : []
    history = history.filter((row) => !row.undone && !selected.includes(row.id))
    return resolved({ count: 1 })
  })
  db.$transaction.mockImplementation(async (callback) => {
    const saved = structuredClone({ blocks, operations, history, revision })
    try {
      return await (callback as (tx: PrismaClient) => Promise<unknown>)(db)
    } catch (error) {
      blocks = saved.blocks
      operations = saved.operations
      history = saved.history
      revision = saved.revision
      throw error
    }
  })
  vi.mocked(postJson).mockImplementation(async (url) =>
    url.endsWith('/prepare') ? { permitId: randomUUID() } : {}
  )
  const handler = createJourneyEditHandler(config, db, hooks)
  const invoke = async (
    request: ReadRequest,
    overrides: Record<string, unknown> = {},
    stage: 'read' | 'output' | 'authoring' = 'read',
    dataHash?: string
  ) => {
    request = readRequest.parse(request)
    const credential = signEnvelope(
      {
        ...config,
        purpose: 'gateway-dynamic-read-v1',
        executorId: randomUUID(),
        subject: 'alice',
        clientId: 'client',
        connectionId: 'connection',
        grantVersion: 1,
        journeyIds: ['journey'],
        mode: 'edit',
        scope: 'journeys:edit',
        requestId: randomUUID(),
        requestHash: fingerprint(request),
        expiresAt: Date.now() + 60000,
        consentExpiresAt: Date.now() + 86400000,
        consentHistoryGeneration: 0,
        ...overrides
      },
      keys.privateKey.export({ format: 'jwk' })
    )
    const body = JSON.stringify({
      request,
      stage,
      ...(stage === 'read' ? { authoringContractVersion: '1' } : {}),
      ...(stage === 'output' ? { dataHash, outputHash: 'a'.repeat(64) } : {})
    })
    return handler(
      new Request('https://journeys.example/mcp/reads', {
        method: 'POST',
        headers: {
          'x-mcp-context': credential,
          'x-mcp-signature': internalSignature(
            credential,
            body,
            config.internalSecret
          )
        },
        body
      })
    )
  }
  const edit = (
    commands: EditInput['commands'] = [
      { type: 'typography_set', blockId: 'text', content: 'Changed' }
    ],
    expectedRevision = revision.toString(),
    key = randomUUID()
  ): ReadRequest => ({
    tool: 'journey_edit',
    input: {
      journeyId: 'journey',
      expectedRevision,
      idempotencyKey: key,
      commands
    }
  })
  return {
    db,
    journey,
    invoke,
    edit,
    state: () => ({ blocks, operations, history, revision })
  }
}

describe('dynamic draft edit owner', () => {
  beforeEach(() => vi.clearAllMocks())

  afterEach(() => vi.unstubAllGlobals())

  it('inserts non-media content beside an unchanged image and restores its sibling order', async () => {
    const { invoke, edit, state } = fixture()
    state().blocks.push({
      ...emptyBlock('journey', 'ImageBlock', 'image'),
      parentBlockId: 'card',
      parentOrder: 2,
      src: 'https://example.com/legacy.jpg',
      action: null
    } as unknown as Block)
    const response = await invoke(
      edit([
        {
          type: 'block_add',
          key: 'heading',
          card: { id: 'card' },
          content: { kind: 'typography', content: 'New heading' },
          placement: { position: 'before', anchor: { id: 'text' } }
        }
      ])
    )
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(state().blocks.find((row) => row.id === 'image')).toMatchObject({
      parentOrder: 3,
      src: 'https://example.com/legacy.jpg'
    })
    expect(
      (
        await invoke({
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            entryId: data.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(200)
    expect(state().blocks.find((row) => row.id === 'image')).toMatchObject({
      parentOrder: 2,
      src: 'https://example.com/legacy.jpg'
    })
  })

  it('retains five batches and clears redo on a new edit while keeping saved operations and audit', async () => {
    const { db, invoke, edit, state } = fixture()
    for (let index = 0; index < 6; index++) {
      expect(
        (
          await invoke(
            edit([
              {
                type: 'typography_set',
                blockId: 'text',
                content: `Edit ${index}`
              }
            ])
          )
        ).status
      ).toBe(200)
    }
    expect(state().history).toHaveLength(5)
    const latest = state().history[4]
    const expiry = latest.expiresAt
    expect(
      (
        await invoke({
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            entryId: latest.id,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(200)
    expect(state().history[4].expiresAt).toEqual(expiry)
    await invoke(
      edit([
        { type: 'typography_set', blockId: 'text', content: 'New direction' }
      ])
    )
    const { data } = await (
      await invoke({ tool: 'journey_history', input: { journeyId: 'journey' } })
    ).json()
    expect(data.redoEntryId).toBeNull()
    expect(state().operations).toHaveLength(8)
    expect(db.mcpEditAudit.create).toHaveBeenCalledTimes(8)
  })

  it('rejects history conflicts with a subsequent human value even with a fresh revision', async () => {
    const { db, invoke, edit, state } = fixture()
    const { data } = await (await invoke(edit())).json()
    await db.block.update({
      where: { id: 'text' },
      data: { content: 'Human edit' }
    })
    const response = await invoke({
      tool: 'journey_undo',
      input: {
        journeyId: 'journey',
        entryId: data.historyId,
        expectedRevision: state().revision.toString(),
        idempotencyKey: randomUUID()
      }
    })
    expect((await response.json()).data.code).toBe('HISTORY_CONFLICT')
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Human edit'
    )
    expect(state().operations).toHaveLength(1)
  })

  it('rechecks AI chat at commit and history restoration while unrelated legacy settings remain editable', async () => {
    const { invoke, edit, state } = fixture()
    const card = state().blocks.find((row) => row.id === 'card')!
    card.showAssistant = false
    card.expandChatByDefault = false
    let enabled = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, options) => {
        const plan = JSON.parse(String(options.body))
        const credential = options.headers['x-mcp-context']
        return enabled
          ? Response.json(
              issueAuthoringDecision(
                credential,
                plan,
                { expiresAt: Date.now() + 60000 } as never,
                config.internalSecret
              )
            )
          : Response.json(
              { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
              { status: 403 }
            )
      })
    )
    const { data } = await (
      await invoke(
        edit([
          {
            type: 'card_chat_set',
            blockId: 'card',
            enabled: true,
            collapse: true
          }
        ])
      )
    ).json()
    expect(data.kind).toBe('historical_receipt')
    enabled = false
    expect(
      (
        await invoke({
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            entryId: data.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(403)
    expect(state().blocks.find((row) => row.id === 'card')?.showAssistant).toBe(
      true
    )
    expect((await invoke(edit())).status).toBe(200)
    expect(state().blocks.find((row) => row.id === 'card')?.showAssistant).toBe(
      true
    )
  })

  it.each(['media', 'placeholder', 'incompatible'])(
    'denies %s before content effects',
    async (kind) => {
      const { invoke, edit, state } = fixture()
      const request =
        kind === 'media'
          ? edit([
              { type: 'image_set', block: { id: 'image' }, alt: 'New alt' }
            ])
          : kind === 'placeholder'
            ? edit([
                {
                  type: 'block_add',
                  card: { id: 'card' },
                  key: 'image',
                  content: { kind: 'image' },
                  placement: { position: 'end' }
                }
              ])
            : edit()
      if (kind === 'incompatible') {
        vi.mocked(postJson).mockImplementation(async (url) => {
          if (url.endsWith('/accept'))
            throw new Error('Participant upgrade required')
          return { permitId: randomUUID() }
        })
      }
      expect((await invoke(request)).status).toBe(403)
      expect(state().operations).toHaveLength(0)
      expect(state().revision).toBe(1n)
    }
  )

  it('saves one batch, recovers its exact receipt and restores the same values through undo and redo', async () => {
    const { invoke, edit, state } = fixture()
    const request = edit()
    const response = await invoke(request)
    expect(response.status).toBe(200)
    const { data: receipt } = await response.json()
    expect(receipt).toMatchObject({
      kind: 'historical_receipt',
      committedRevision: '2'
    })
    expect(state().blocks.find((row) => row.id === 'sibling')?.content).toBe(
      null
    )
    expect((await (await invoke(request)).json()).data).toEqual(receipt)
    expect(
      (
        await (
          await invoke({
            tool: 'journey_operation_get',
            input: { journeyId: 'journey', operationId: receipt.operationId }
          })
        ).json()
      ).data
    ).toEqual(receipt)
    expect(state().history).toHaveLength(1)
    const action = (tool: 'journey_undo' | 'journey_redo'): ReadRequest => ({
      tool,
      input: {
        journeyId: 'journey',
        entryId: receipt.historyId,
        expectedRevision: state().revision.toString(),
        idempotencyKey: randomUUID()
      }
    })
    expect((await invoke(action('journey_undo'))).status).toBe(200)
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Original'
    )
    expect((await invoke(action('journey_redo'))).status).toBe(200)
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Changed'
    )
    expect(state().history).toHaveLength(1)
    expect(state().operations).toHaveLength(3)
  })

  it.each([
    'disabled',
    'published',
    'template',
    'templateSite',
    'foreign',
    'view',
    'expired',
    'legacy',
    'version',
    'resource',
    'payload'
  ])('denies %s without a saved operation or history', async (condition) => {
    const { journey, invoke, edit, state } = fixture()
    if (condition === 'disabled') journey.aiEditingEnabled = false
    if (condition === 'published') journey.status = 'published'
    if (condition === 'template') journey.template = true
    if (condition === 'templateSite') journey.templateSite = true
    if (condition === 'foreign') journey.team.userTeams = []
    const overrides =
      condition === 'view'
        ? { mode: 'view' }
        : condition === 'expired'
          ? { expiresAt: Date.now() - 1 }
          : condition === 'legacy'
            ? { policy: 'fixed-journeys' }
            : condition === 'version'
              ? { policyVersion: 2 }
              : condition === 'resource'
                ? { journeyIds: ['foreign'] }
                : condition === 'payload'
                  ? { requestHash: 'a'.repeat(64) }
                  : {}
    const response = await invoke(edit(), overrides)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'ACCESS_DENIED_OR_NOT_FOUND'
    })
    expect(state().operations).toHaveLength(0)
    expect(state().history).toHaveLength(0)
    expect(state().revision).toBe(1n)
  })

  it('rechecks eligibility and revision after acceptance and owning lock waits', async () => {
    let change: () => Promise<void> = async () => undefined
    const { db, journey, invoke, edit, state } = fixture({
      checkpoint: async (point) => {
        if (point === 'after_accept') await change()
      }
    })
    change = async () => {
      journey.aiEditingEnabled = false
    }
    expect((await invoke(edit())).status).toBe(403)
    expect(state().operations).toHaveLength(0)
    journey.aiEditingEnabled = true
    change = async () => {
      await db.block.update({
        where: { id: 'text' },
        data: { content: 'Human' }
      })
    }
    const response = await invoke(edit())
    expect((await response.json()).data.code).toBe('REVISION_CONFLICT')
    expect(state().operations).toHaveLength(0)
  })

  it('denies recovery and history after eligibility or edit authority is lost', async () => {
    const { journey, invoke, edit } = fixture()
    const request = edit()
    const { data } = await (await invoke(request)).json()
    journey.aiEditingEnabled = false
    for (const operation of [
      request,
      {
        tool: 'journey_operation_get',
        input: { journeyId: 'journey', operationId: data.operationId }
      },
      { tool: 'journey_history', input: { journeyId: 'journey' } }
    ] as ReadRequest[]) {
      expect((await invoke(operation)).status).toBe(403)
    }
    expect(
      (await invoke(request, {}, 'output', fingerprint(data))).status
    ).toBe(403)
    journey.aiEditingEnabled = true
    expect(
      (
        await invoke(
          { tool: 'journey_history', input: { journeyId: 'journey' } },
          { mode: 'view' }
        )
      ).status
    ).toBe(403)
  })

  it('rejects stale revisions, mixed invalid batches and reused keys without partial saves', async () => {
    const { invoke, edit, state } = fixture()
    const response = await invoke(edit(undefined, '0'))
    expect((await response.json()).data.code).toBe('REVISION_CONFLICT')
    const mixed = await invoke(
      edit([
        { type: 'typography_set', blockId: 'text', content: 'Partial' },
        { type: 'typography_set', blockId: 'foreign', content: 'Invalid' }
      ])
    )
    expect(mixed.status).toBe(403)
    expect(state().revision).toBe(1n)
    const key = randomUUID()
    await invoke(edit(undefined, '1', key))
    expect(
      (
        await (
          await invoke(
            edit(
              [{ type: 'typography_set', blockId: 'text', content: 'Other' }],
              '2',
              key
            )
          )
        ).json()
      ).data.code
    ).toBe('IDEMPOTENCY_KEY_REUSED')
    expect(state().history).toHaveLength(1)
  })
})

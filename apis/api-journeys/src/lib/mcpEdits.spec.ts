import { generateKeyPairSync, randomUUID } from 'node:crypto'

import orderBy from 'lodash/orderBy'
import { mockDeep } from 'vitest-mock-extended'

import { Prisma as PrismaValues } from '@core/prisma/journeys/client'
import type {
  JourneyEditEvent,
  McpJourneyActivity,
  Prisma,
  PrismaClient
} from '@core/prisma/journeys/client'
import { dynamicPolicy } from '@core/yoga/mcp/accessPolicy'
import {
  type AuthoringFeature,
  type AuthoringPlan,
  authoringPlan,
  issueAuthoringDecision
} from '@core/yoga/mcp/authoringContract'
import {
  type EditInput,
  historyResult,
  operationReceipt
} from '@core/yoga/mcp/editContract'
import { mockJourneyActivityOperations } from '@core/yoga/mcp/journeyActivity.mock'
import { type ReadyMedia, mediaSourceKey } from '@core/yoga/mcp/mediaContract'
import {
  type ReadCredential,
  type ReadRequest,
  fingerprint,
  internalSignature,
  postJson,
  readRequest,
  signEnvelope,
  verifyReadCredential
} from '@core/yoga/mcp/readContract'

import { subscribeAdminJourneyUpdates } from './adminJourneyUpdates'
import { readJourneyActivity, signalJourneyActivity } from './mcpActivity'
import { type JourneyEditHooks, createJourneyEditHandler } from './mcpEdits'
import { cleanupJourneyEdits, reconcileJourneyEdits } from './mcpEditsStore'
import { resolveEditMedia } from './mcpMediaClient'
import { createJourneyReadHandler } from './mcpReads'
import { emptyBlock } from './mcpStructureState'

describe('active edit recovery', () => {
  it('preserves an edit paused before acceptance while another handler reconciles', async () => {
    const now = new Date()
    const execution = {
      id: '',
      executorId: '',
      status: 'prepared',
      responseExpiresAt: new Date(now.getTime() + 60000),
      reportedAt: null
    }
    let statusDuringRecovery: string | undefined
    const { db, invoke, edit, state } = fixture({
      now: () => now,
      checkpoint: async (point) => {
        if (point !== 'before_accept') return
        db.mcpEditExecution.findMany.mockResolvedValueOnce([execution] as never)
        await reconcileJourneyEdits(db, config)
        statusDuringRecovery = execution.status
      }
    })
    db.mcpEditExecution.create.mockImplementation(({ data }) => {
      Object.assign(execution, data)
      return resolved(execution)
    })
    db.mcpEditExecution.findUnique.mockImplementation(() => resolved(execution))
    db.mcpEditExecution.findUniqueOrThrow.mockImplementation(() =>
      resolved(execution)
    )
    db.mcpEditExecution.updateMany.mockImplementation(({ data }) => {
      Object.assign(execution, data)
      return resolved({ count: 1 })
    })
    db.mcpEditExecution.update.mockImplementation(({ data }) => {
      Object.assign(execution, data)
      return resolved(execution)
    })

    const response = await invoke(edit())

    expect(response.status).toBe(200)
    expect(statusDuringRecovery).toBe('prepared')
    expect(postJson).not.toHaveBeenCalledWith(
      expect.stringContaining('/fence'),
      expect.anything(),
      expect.anything()
    )
    expect(state().history).toHaveLength(1)
    expect(execution.status).toBe('committed')
  })
})

describe('Last modified after MCP saves', () => {
  it('advances the journey timestamp for a block-only save with one history action', async () => {
    const now = new Date('2026-12-20T12:00:00Z')
    const { invoke, edit, journey, state } = fixture({ now: () => now })
    const otherJourney = {
      id: 'other',
      updatedAt: new Date('2026-12-20T00:00:00Z')
    }
    const lastModifiedOrder = () =>
      orderBy([journey, otherJourney], 'updatedAt', 'desc').map(({ id }) => id)
    expect(lastModifiedOrder()).toEqual(['other', 'journey'])

    const response = await invoke(edit())

    expect(response.status).toBe(200)
    expect(journey.updatedAt).toEqual(now)
    expect(lastModifiedOrder()).toEqual(['journey', 'other'])
    expect(state().blocks.find(({ id }) => id === 'text')?.content).toBe(
      'Changed'
    )
    expect(state().history).toHaveLength(1)
    expect(state().events).toMatchObject([{ kind: 'edit' }])
  })

  it('keeps the timestamp for a rejected save', async () => {
    const { invoke, edit, journey, state } = fixture({
      now: () => new Date('2026-12-20T12:00:00Z')
    })
    const updatedAt = journey.updatedAt
    const before = structuredClone(state())

    const response = await invoke(edit(undefined, '99'))
    expect((await response.json()).data.code).toBe('REVISION_CONFLICT')
    expect(journey.updatedAt).toEqual(updatedAt)
    expect(state()).toEqual(before)
  })

  it('keeps the timestamp for a semantic no-op', async () => {
    const { db, invoke, edit, journey, state } = fixture({
      now: () => new Date('2026-12-20T12:00:00Z')
    })
    const updatedAt = journey.updatedAt

    const response = await invoke(
      edit([{ type: 'typography_set', blockId: 'text', content: 'Original' }])
    )

    expect(response.status).toBe(200)
    expect(journey.updatedAt).toEqual(updatedAt)
    expect(db.journey.update).not.toHaveBeenCalled()
    expect(state().revision).toBe(1n)
    expect(state().history).toHaveLength(0)
    expect(state().events).toHaveLength(0)
  })

  it('keeps the timestamp and original receipt on an exact replay at a later time', async () => {
    let time = new Date('2026-12-20T12:00:00Z')
    const { invoke, edit, journey, state } = fixture({ now: () => time })
    const request = edit()
    const response = await invoke(request)
    expect(response.status).toBe(200)
    const receipt = await response.json()
    const updatedAt = journey.updatedAt
    const committed = structuredClone(state())
    time = new Date('2026-12-20T13:00:00Z')

    const replay = await invoke(request)

    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(receipt)
    expect(journey.updatedAt).toEqual(updatedAt)
    expect(state()).toEqual(committed)
  })

  it.each(['after_content', 'after_history', 'before_commit'] as const)(
    'rolls back the timestamp with the edit on failure at %s',
    async (failurePoint) => {
      const now = new Date('2026-12-20T12:00:00Z')
      let timestampBeforeFailure: Date | undefined
      const { invoke, edit, journey, state } = fixture({
        now: () => now,
        checkpoint: async (point) => {
          if (point !== failurePoint) return
          timestampBeforeFailure = journey.updatedAt
          throw new Error('Controlled rollback')
        }
      })
      const updatedAt = journey.updatedAt
      const before = structuredClone(state())

      expect((await invoke(edit())).status).not.toBe(200)
      expect(timestampBeforeFailure).toEqual(now)
      expect(journey.updatedAt).toEqual(updatedAt)
      expect(state()).toEqual(before)
    }
  )

  it('advances the timestamp for undo and redo without adding history entries or replay actions', async () => {
    let time = new Date('2026-12-20T12:00:00Z')
    const { invoke, edit, journey, state } = fixture({ now: () => time })
    const saved = await invoke(edit())
    expect(saved.status).toBe(200)
    const { data: receipt } = await saved.json()

    for (const [tool, content, saveTime] of [
      ['journey_undo', 'Original', '2026-12-20T13:00:00Z'],
      ['journey_redo', 'Changed', '2026-12-20T14:00:00Z']
    ] as const) {
      time = new Date(saveTime)
      const request: ReadRequest = {
        tool,
        input: {
          journeyId: 'journey',
          expectedRevision: state().revision.toString(),
          entryId: receipt.historyId,
          idempotencyKey: randomUUID()
        }
      }
      const response = await invoke(request)
      expect(response.status).toBe(200)
      const result = await response.json()
      expect(journey.updatedAt).toEqual(new Date(saveTime))
      expect(state().blocks.find(({ id }) => id === 'text')?.content).toBe(
        content
      )
      expect(state().history).toHaveLength(1)
      expect(state().history[0].id).toBe(receipt.historyId)
      const committed = structuredClone(state())
      time = new Date(time.getTime() + 60000)
      const replay = await invoke(request)
      expect(replay.status).toBe(200)
      expect(await replay.json()).toEqual(result)
      expect(journey.updatedAt).toEqual(new Date(saveTime))
      expect(state()).toEqual(committed)
    }
    expect(state().events.map(({ kind }) => kind)).toEqual([
      'edit',
      'undo',
      'redo'
    ])
    expect(state().operations).toHaveLength(3)
  })
})

describe('committed Admin notices', () => {
  it('keeps advisory activity storage failure out of the edit result', async () => {
    const { db, invoke, edit, state } = fixture()
    db.mcpJourneyActivityOperation.create.mockRejectedValueOnce(
      new Error('Activity store unavailable')
    )
    expect((await invoke(edit())).status).toBe(200)
    expect(state().history).toHaveLength(1)
  })

  it.each(['timeout', 'cancelled', 'permission denied'])(
    'clears an edit operation after %s',
    async (reason) => {
      const { invoke, edit, activityOperations, state } = fixture({
        checkpoint: async (point) => {
          if (point === 'before_accept') throw new Error(reason)
        }
      })
      const response = await invoke(edit())
      expect(response.status).toBe(403)
      expect(activityOperations.size).toBe(0)
      expect(state().history).toHaveLength(0)
    }
  )

  it('shows the first edit during a delayed permission response and on editor reconnect', async () => {
    let permissionReached!: () => void
    let releasePermission!: () => void
    const waiting = new Promise<void>((resolve) => {
      permissionReached = resolve
    })
    const permission = new Promise<void>((resolve) => {
      releasePermission = resolve
    })
    const { db, invoke, edit, state, activityOperations } = fixture({
      checkpoint: async (point) => {
        if (point !== 'before_accept') return
        permissionReached()
        await permission
      }
    })
    const pending = invoke(edit())
    await waiting
    try {
      expect(state().revision).toBe(1n)
      expect(state().history).toHaveLength(0)
      expect(await readJourneyActivity(db, 'journey', config)).toBe(true)
      const reconnect = subscribeAdminJourneyUpdates(
        db,
        'journey',
        'alice',
        config
      )
      expect((await reconnect.next()).value).toMatchObject({
        agentActive: true,
        currentRevision: '1'
      })
      await reconnect.return?.()
      expect(await readJourneyActivity(db, 'other-journey', config)).toBe(false)
    } finally {
      releasePermission()
      await pending
    }
    expect(activityOperations.size).toBe(0)
    expect(state().history).toHaveLength(1)
  })

  it('starts visible activity on the first content-changing save without an explicit signal', async () => {
    const now = () => new Date('2026-12-04T00:00:00Z')
    const { db, invoke, edit } = fixture({ now })
    const response = await invoke(edit())
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data.activity).toEqual({
      activityId: expect.any(String),
      expiresAt: '2026-12-04T00:30:00.000Z',
      observedAt: 'commit'
    })
    vi.mocked(postJson).mockResolvedValue({ connectionIds: ['connection'] })
    expect(await readJourneyActivity(db, 'journey', config, now)).toBe(true)
  })

  it('reuses active work on a second save and returns an unchanged original receipt on replay', async () => {
    let time = new Date('2026-12-04T00:00:00Z')
    const { invoke, edit, active } = fixture({ now: () => time })
    const request = edit()
    const first = (await (await invoke(request)).json()).data
    time = new Date('2026-12-04T00:10:00Z')
    const second = (
      await (
        await invoke(
          edit([
            { type: 'typography_set', blockId: 'text', content: 'Second edit' }
          ])
        )
      ).json()
    ).data
    expect(second.activity).toEqual({
      ...first.activity,
      expiresAt: '2026-12-04T00:40:00.000Z'
    })
    time = new Date('2026-12-04T00:20:00Z')
    expect((await (await invoke(request)).json()).data).toEqual(first)
    time = new Date('2026-12-04T00:39:00Z')
    expect(await active()).toBe(true)
    time = new Date('2026-12-04T00:40:00Z')
    expect(await active()).toBe(false)
  })

  it('does not restart expired work on replay and keeps a replacement ID on a delayed replay', async () => {
    let time = new Date('2026-12-04T00:00:00Z')
    const now = () => time
    const { invoke, edit, active, signal } = fixture({ now })
    const request = edit()
    const first = (await (await invoke(request)).json()).data
    time = new Date('2026-12-04T00:30:00Z')
    expect((await (await invoke(request)).json()).data).toEqual(first)
    expect(await active()).toBe(false)
    const next = (
      await (
        await invoke(
          edit([
            { type: 'typography_set', blockId: 'text', content: 'Fresh edit' }
          ])
        )
      ).json()
    ).data
    expect(next.activity.activityId).not.toBe(first.activity.activityId)
    expect((await (await invoke(request)).json()).data).toEqual(first)
    expect((await signal('renew', next.activity.activityId)).active).toBe(true)
  })

  it.each(['active', 'expired', 'finished'] as const)(
    'undo and redo only renew %s work without starting it',
    async (status) => {
      let time = new Date('2026-12-04T00:00:00Z')
      const { invoke, edit, state, active, signal } = fixture({
        now: () => time
      })
      const saved = (await (await invoke(edit())).json()).data
      if (status === 'finished')
        await signal('finish', saved.activity.activityId)
      time = new Date(
        status === 'expired' ? '2026-12-04T00:30:00Z' : '2026-12-04T00:10:00Z'
      )
      for (const tool of ['journey_undo', 'journey_redo'] as const) {
        const response = await invoke({
          tool,
          input: {
            journeyId: 'journey',
            expectedRevision: state().revision.toString(),
            entryId: saved.historyId,
            idempotencyKey: randomUUID()
          }
        })
        expect(response.status).toBe(200)
        expect((await response.json()).data.activity).toBeUndefined()
        expect(await active()).toBe(status === 'active')
      }
      time = new Date('2026-12-04T00:30:00Z')
      expect(await active()).toBe(status === 'active')
    }
  )

  it('rolls back the notice with a failed save', async () => {
    const { invoke, edit, state, active } = fixture({
      checkpoint: async (point) => {
        if (point === 'before_commit') throw new Error('controlled rollback')
      }
    })
    expect((await invoke(edit())).status).not.toBe(200)
    expect(state().notice).toBeNull()
    expect(state().revision).toBe(1n)
    expect(await active()).toBe(false)
  })

  it('records the committed revision and directly edited Card in the save transaction', async () => {
    const { db, invoke, edit, active } = fixture()
    expect((await invoke(edit())).status).toBe(200)
    expect(db.journeyRevision.update).toHaveBeenCalledWith({
      where: { journeyId: 'journey' },
      data: { lastMcpRevision: 2n, lastMcpFocusStepId: 'step' }
    })
    expect(await active()).toBe(true)
  })

  it('does not notify again for a no-op or an exact idempotent replay', async () => {
    const { db, invoke, edit, active } = fixture()
    const unchanged = await invoke(
      edit([{ type: 'typography_set', blockId: 'text', content: 'Original' }])
    )
    expect((await unchanged.json()).data.activity).toBeUndefined()
    expect(await active()).toBe(false)
    expect(db.journeyRevision.update).not.toHaveBeenCalled()
    const request = edit()
    await invoke(request)
    await invoke(request)
    expect(db.journeyRevision.update).toHaveBeenCalledTimes(1)
    expect(await active()).toBe(true)
  })

  it('chooses the last authored surviving Card, excluding reorders and deleted targets', async () => {
    const { db, invoke, edit } = fixture()
    const response = await invoke(
      edit([
        {
          type: 'step_add',
          key: 'second',
          cardKey: 'second_card',
          placement: { position: 'end' }
        },
        { type: 'typography_set', blockId: 'text', content: 'Last authored' },
        { type: 'steps_reorder', steps: [{ local: 'second' }, { id: 'step' }] }
      ])
    )
    expect(response.status).toBe(200)
    expect(db.journeyRevision.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastMcpFocusStepId: 'step' })
      })
    )
  })

  describe.each([
    'block_remove',
    'poll_option_remove',
    'multiselect_option_remove'
  ] as const)('%s focus', (type) => {
    it.each(['removal-only', 'edit-then-remove', 'remove-then-edit'] as const)(
      'records the last directly authored surviving Card for %s',
      async (order) => {
        const { invoke, edit, state } = fixture()
        const setup = await invoke(
          edit([
            {
              type: 'step_add',
              key: 'second',
              cardKey: 'second_card',
              placement: { position: 'end' },
              content: [
                {
                  key: 'second_content',
                  content:
                    type === 'block_remove'
                      ? { kind: 'typography', content: 'Remove me' }
                      : {
                          kind:
                            type === 'poll_option_remove'
                              ? 'poll'
                              : 'multiselect',
                          options: [
                            { key: 'remove_option', label: 'Remove me' },
                            { key: 'keep_option', label: 'Keep me' },
                            { key: 'other_option', label: 'Other' }
                          ]
                        }
                }
              ]
            }
          ])
        )
        expect(setup.status).toBe(200)
        const { data } = await setup.json()
        const removal: EditInput['commands'][number] = {
          type,
          block: {
            id:
              type === 'block_remove'
                ? data.idMap.second_content
                : data.idMap.remove_option
          }
        }
        const heading: EditInput['commands'][number] = {
          type: 'typography_set',
          blockId: 'text',
          content: 'Changed first Card'
        }
        const response = await invoke(
          edit(
            order === 'removal-only'
              ? [removal]
              : order === 'edit-then-remove'
                ? [heading, removal]
                : [removal, heading]
          )
        )
        expect(response.status).toBe(200)
        expect(state().notice).toEqual({
          lastMcpRevision: state().revision,
          lastMcpFocusStepId:
            order === 'remove-then-edit' ? 'step' : data.idMap.second
        })
      }
    )
  })

  it('does not focus a Card for a settings-only save', async () => {
    const { invoke, edit, state } = fixture()
    expect(
      (
        await invoke(
          edit([{ type: 'journey_details_set', title: 'Updated title' }])
        )
      ).status
    ).toBe(200)
    expect(state().notice).toEqual({
      lastMcpRevision: state().revision,
      lastMcpFocusStepId: null
    })
  })

  it('does not focus a Card when its Step is removed', async () => {
    const { db, invoke, edit } = fixture()
    expect(
      (await invoke(edit([{ type: 'step_remove', step: { id: 'step' } }])))
        .status
    ).toBe(200)
    expect(db.journeyRevision.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastMcpFocusStepId: null })
      })
    )
  })

  it('focuses the last newly authored Card and skips its incidental predecessor changes', async () => {
    const { invoke, edit, state } = fixture()
    const result = await invoke(
      edit([
        { type: 'typography_set', blockId: 'text', content: 'First edit' },
        {
          type: 'step_add',
          key: 'last',
          cardKey: 'last_card',
          placement: { position: 'end' },
          connection: { predecessor: { id: 'step' }, successor: null }
        }
      ])
    )
    expect(result.status).toBe(200)
    const { data } = await result.json()
    expect(state().notice?.lastMcpFocusStepId).toBe(data.idMap.last)
  })

  it('focuses the Card of the last local block edit after an intervening edit on another Card', async () => {
    const { invoke, edit, state } = fixture()
    const setup = await invoke(
      edit([
        {
          type: 'step_add',
          key: 'second',
          cardKey: 'second_card',
          placement: { position: 'end' },
          content: [
            {
              key: 'second_text',
              content: { kind: 'typography', content: 'Second Card' }
            }
          ]
        }
      ])
    )
    expect(setup.status).toBe(200)
    const { data } = await setup.json()
    const response = await invoke(
      edit([
        {
          type: 'block_add',
          key: 'new',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: { kind: 'button', label: 'Continue' }
        },
        {
          type: 'typography_set',
          blockId: data.idMap.second_text,
          content: 'Changed second Card'
        },
        { type: 'button_set', blockId: '$new', variant: 'outlined' }
      ])
    )
    expect(response.status).toBe(200)
    expect(state().notice?.lastMcpFocusStepId).toBe('step')
  })

  it('rejects a stale compare-and-save without recording an update', async () => {
    const { invoke, edit, state, active } = fixture()
    expect((await (await invoke(edit(undefined, '99'))).json()).data.code).toBe(
      'REVISION_CONFLICT'
    )
    expect(state().notice).toBeNull()
    expect(await active()).toBe(false)
  })
})

vi.mock('./mcpMediaClient', async (original) => ({
  ...(await original<typeof import('./mcpMediaClient')>()),
  resolveEditMedia: vi.fn()
}))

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
type Block = Prisma.BlockGetPayload<{ include: { action: true } }>
type Operation = Prisma.McpEditOperationGetPayload<Record<string, never>>
type History = Prisma.McpEditHistoryGetPayload<Record<string, never>>

function resolved(value: unknown): never {
  return Promise.resolve(value) as never
}

describe('edit result cleanup', () => {
  beforeEach(() => vi.clearAllMocks())

  it('preserves the first locked retirement timestamp, avoids repeat marker writes and cleans late effects', async () => {
    let now = new Date('2026-12-20T00:00:00Z')
    const firstRetiredAt = new Date('2026-12-19T00:00:00Z')
    const db = mockDeep<PrismaClient>()
    mockJourneyActivityOperations(db)
    const namespace = {
      id: 'connection',
      actorId: 'alice' as string | null,
      clientId: 'client' as string | null,
      retiredAt: null as Date | null
    }
    const effects = new Map([
      ['completed', 'settled'],
      ['unfinished', 'pending']
    ])
    let unfinished = 1
    let markerChanges = 0
    db.mcpEditNamespace.findMany.mockImplementation(({ where } = {}) =>
      resolved(where?.id ? [] : [{ ...namespace }])
    )
    db.$transaction.mockImplementation(async (callback) => {
      namespace.retiredAt ??= firstRetiredAt
      return (callback as (tx: PrismaClient) => Promise<unknown>)(db)
    })
    db.mcpEditNamespace.update.mockImplementation(({ data }) => {
      markerChanges++
      Object.assign(namespace, data)
      return resolved(namespace)
    })
    db.mcpEditNamespace.updateMany.mockImplementation(({ where, data }) => {
      const matches =
        (where?.retiredAt !== null || namespace.retiredAt === null) &&
        (!where?.OR ||
          namespace.actorId !== null ||
          namespace.clientId !== null)
      if (!matches) return resolved({ count: 0 })
      markerChanges++
      Object.assign(namespace, data)
      return resolved({ count: 1 })
    })
    db.mcpEditExecution.count.mockImplementation(() => resolved(unfinished))
    db.mcpEditEffect.deleteMany.mockImplementation(({ where } = {}) => {
      const statuses = (where?.status as { in: string[] }).in
      const selected = [...effects].filter(([, status]) =>
        statuses.includes(status)
      )
      for (const [id] of selected) effects.delete(id)
      return resolved({ count: selected.length })
    })
    vi.mocked(postJson).mockImplementation(async () => ({
      observedAt: now.toISOString(),
      connections: [
        {
          id: 'connection',
          userId: 'alice',
          clientId: 'client',
          expiresAt: now.toISOString(),
          revokedAt: null,
          historyGeneration: 0,
          accountRetired: true,
          historyPurgeRequestedAt: null
        }
      ]
    }))

    expect(await cleanupJourneyEdits(db, config, () => now)).toBe(0)
    expect(namespace.retiredAt).toEqual(firstRetiredAt)
    expect(namespace.actorId).toBe('alice')
    expect(namespace.clientId).toBe('client')
    expect([...effects]).toEqual([['unfinished', 'pending']])
    expect(db.mcpEditOperation.deleteMany).not.toHaveBeenCalled()

    unfinished = 0
    now = new Date('2026-12-21T00:00:00Z')
    effects.set('unfinished', 'delivered')
    expect(await cleanupJourneyEdits(db, config, () => now)).toBe(0)
    expect(namespace).toEqual({
      id: 'connection',
      actorId: null,
      clientId: null,
      retiredAt: firstRetiredAt
    })
    expect(effects.size).toBe(0)
    expect(db.mcpEditExecution.deleteMany).toHaveBeenCalledWith({
      where: { connectionId: 'connection', reportedAt: { not: null } }
    })
    expect(db.mcpEditOperation.deleteMany).toHaveBeenCalledWith({
      where: { namespaceId: 'connection', effects: { none: {} } }
    })

    markerChanges = 0
    now = new Date('2026-12-22T00:00:00Z')
    expect(await cleanupJourneyEdits(db, config, () => now)).toBe(0)
    expect(markerChanges).toBe(0)
    expect(namespace.retiredAt).toEqual(firstRetiredAt)
    effects.set('late', 'settled')
    expect(await cleanupJourneyEdits(db, config, () => now)).toBe(0)
    expect(effects.size).toBe(0)
    expect(markerChanges).toBe(0)
  })

  it.each([false, true])(
    'does not rewrite SQL NULL results on repeated cleanup, accountRetired=%s',
    async (accountRetired) => {
      const now = new Date('2026-12-20T00:00:00Z')
      const db = mockDeep<PrismaClient>()
      mockJourneyActivityOperations(db)
      const namespace = {
        id: 'connection',
        actorId: 'alice',
        clientId: 'client',
        retiredAt: null
      }
      const operations = [
        { id: 'expired', result: { saved: true }, resultExpiresAt: now },
        { id: 'sql-null', result: PrismaValues.DbNull, resultExpiresAt: now },
        {
          id: 'json-null',
          result: PrismaValues.JsonNull,
          resultExpiresAt: now
        },
        {
          id: 'retained',
          result: { saved: true },
          resultExpiresAt: new Date(now.getTime() + 1)
        }
      ].map((operation) => ({
        ...operation,
        idempotencyKey: operation.id,
        payloadHash: `fingerprint-${operation.id}`,
        completedAt: new Date(now.getTime() - 30 * 86400000)
      }))
      const markers = () =>
        operations.map(
          ({
            id,
            idempotencyKey,
            payloadHash,
            completedAt,
            resultExpiresAt
          }) => ({
            id,
            idempotencyKey,
            payloadHash,
            completedAt,
            resultExpiresAt
          })
        )
      const originalMarkers = markers()
      db.mcpEditNamespace.findMany.mockImplementation(({ where } = {}) =>
        resolved(where?.id ? [] : [namespace])
      )
      db.$transaction.mockImplementation(async (callback) =>
        (callback as (tx: PrismaClient) => Promise<unknown>)(db)
      )
      db.mcpEditExecution.count.mockResolvedValue(1)
      db.mcpEditOperation.updateMany.mockImplementation(({ where, data }) => {
        const matches = operations.filter(
          (operation) =>
            (where?.result === undefined ||
              operation.result !== PrismaValues.DbNull) &&
            (where?.resultExpiresAt === undefined ||
              operation.resultExpiresAt <= now)
        )
        for (const operation of matches) operation.result = data.result as never
        return resolved({ count: matches.length })
      })
      vi.mocked(postJson).mockResolvedValue({
        observedAt: now.toISOString(),
        connections: [
          {
            id: namespace.id,
            userId: namespace.actorId,
            clientId: namespace.clientId,
            expiresAt: now.toISOString(),
            revokedAt: null,
            historyGeneration: 0,
            accountRetired,
            historyPurgeRequestedAt: null
          }
        ]
      })

      expect(await cleanupJourneyEdits(db, config, () => now)).toBe(0)
      expect(
        await db.mcpEditOperation.updateMany.mock.results[0].value
      ).toEqual({
        count: accountRetired ? 3 : 2
      })
      expect(await cleanupJourneyEdits(db, config, () => now)).toBe(0)
      expect(
        await db.mcpEditOperation.updateMany.mock.results[1].value
      ).toEqual({
        count: 0
      })
      expect(db.mcpEditOperation.updateMany).toHaveBeenLastCalledWith({
        where: {
          namespaceId: namespace.id,
          result: { not: PrismaValues.DbNull },
          ...(accountRetired ? {} : { resultExpiresAt: { lte: now } })
        },
        data: { result: PrismaValues.DbNull }
      })
      expect(markers()).toEqual(originalMarkers)
      expect(db.mcpEditOperation.deleteMany).not.toHaveBeenCalled()
      expect(operations[3].result).toEqual(
        accountRetired ? PrismaValues.DbNull : { saved: true }
      )
    }
  )
})

function featureAuthority() {
  const disabled = new Set<AuthoringFeature>()
  const requests: AuthoringPlan[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_url, options) => {
      if (typeof options?.body !== 'string')
        throw new Error('Expected a serialized authoring plan')
      const plan = authoringPlan.parse(JSON.parse(options.body))
      const credential = new Headers(options?.headers).get('x-mcp-context')!
      requests.push(plan)
      if (plan.features.some((feature) => disabled.has(feature)))
        return Response.json(
          { error: 'ACCESS_DENIED_OR_NOT_FOUND' },
          { status: 403 }
        )
      return Response.json(
        issueAuthoringDecision(
          credential,
          plan,
          verifyReadCredential(credential, config),
          config.internalSecret
        )
      )
    })
  )
  return { disabled, requests }
}

const gatedFeatures = ['aiChatEditor', 'editJourneyTrackingMetrics'] as const

function gatedCommand(
  feature: (typeof gatedFeatures)[number]
): EditInput['commands'][number] {
  return feature === 'aiChatEditor'
    ? {
        type: 'card_chat_set',
        blockId: 'card',
        enabled: true,
        collapse: true
      }
    : {
        type: 'tracking_set',
        block: { id: 'card' },
        eventLabel: 'custom1'
      }
}

function fixture(hooks: JourneyEditHooks = {}, media = false) {
  const db = mockDeep<PrismaClient>()
  const activityOperations = mockJourneyActivityOperations(db)
  const journey = {
    id: 'journey',
    slug: 'saved-journey',
    publishedAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-12-19T00:00:00Z'),
    menuStepBlockId: null,
    logoImageBlockId: null as string | null,
    languageId: '529',
    teamId: 'team',
    status: 'draft',
    website: false as boolean | null,
    aiEditingEnabled: true,
    aiEditingGeneration: 1n,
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
  let effects: Array<Record<string, unknown>> = []
  let events: JourneyEditEvent[] = []
  let operations: Operation[] = []
  let history: History[] = []
  let activity: McpJourneyActivity | null = null
  let revision = 1n
  let notice: {
    lastMcpRevision: bigint
    lastMcpFocusStepId: string | null
  } | null = null
  db.journeyEditEvent.createMany.mockImplementation((args) => {
    const data = args!.data
    const rows = Array.isArray(data) ? data : [data]
    events.push(
      ...rows.map(
        (row) =>
          ({
            id: randomUUID(),
            occurredAt: new Date('2026-12-16T00:00:00Z'),
            ...row
          }) as JourneyEditEvent
      )
    )
    return resolved({ count: rows.length })
  })
  db.$executeRaw.mockResolvedValue(1)
  db.journey.findUnique.mockImplementation(() => resolved(journey))
  db.journey.findMany.mockResolvedValue([])
  db.journey.findFirst.mockResolvedValue(null)
  db.journey.findUniqueOrThrow.mockImplementation(() => resolved(journey))
  db.journey.update.mockImplementation(({ data }) => {
    Object.assign(journey, data)
    return resolved(journey)
  })
  db.journeyProfile.findUnique.mockResolvedValue({
    acceptedTermsAt: new Date()
  } as never)
  db.journeyProfile.findMany.mockResolvedValue([{ userId: 'alice' }] as never)
  db.mcpJourneyActivity.findUnique.mockImplementation(() => resolved(activity))
  db.mcpJourneyActivity.upsert.mockImplementation(({ create }) => {
    activity = { ...create } as McpJourneyActivity
    return resolved(activity)
  })
  db.mcpJourneyActivity.update.mockImplementation(({ data }) => {
    Object.assign(activity!, data)
    return resolved(activity)
  })
  db.mcpJourneyActivity.updateMany.mockImplementation(({ data, where }) => {
    const now = hooks.now?.() ?? new Date()
    if (
      !activity ||
      activity.finishedAt ||
      activity.expiresAt <= now ||
      activity.connectionId !== where?.connectionId ||
      activity.journeyId !== where.journeyId ||
      activity.actorId !== where.actorId ||
      activity.clientId !== where.clientId ||
      activity.grantVersion !== where.grantVersion ||
      activity.aiEditingGeneration !== where.aiEditingGeneration
    )
      return resolved({ count: 0 })
    Object.assign(activity, data)
    return resolved({ count: 1 })
  })
  db.mcpJourneyActivity.findMany.mockImplementation(({ where } = {}) =>
    resolved(
      activity &&
        !activity.finishedAt &&
        activity.expiresAt > (hooks.now?.() ?? new Date()) &&
        !where?.connectionId
        ? [activity]
        : []
    )
  )
  db.mcpJourneyActivity.findFirst.mockImplementation(() =>
    resolved(
      activity &&
        !activity.finishedAt &&
        activity.expiresAt > (hooks.now?.() ?? new Date())
        ? activity
        : null
    )
  )
  db.journeyRevision.findUnique.mockImplementation(() =>
    resolved({ revision, ...notice })
  )
  db.journeyRevision.update.mockImplementation(({ data }) => {
    notice = {
      lastMcpRevision: data.lastMcpRevision as bigint,
      lastMcpFocusStepId: data.lastMcpFocusStepId as string | null
    }
    return resolved({ revision, ...notice })
  })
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
  db.block.count.mockImplementation(({ where } = {}) =>
    resolved(
      blocks.filter((block) =>
        Object.entries(where ?? {}).every(
          ([field, value]) => block[field as keyof Block] === value
        )
      ).length
    )
  )
  db.block.findUnique.mockImplementation((args) =>
    resolved(blocks.find((row) => row.id === args.where.id))
  )
  db.block.findUniqueOrThrow.mockImplementation((args) =>
    resolved(blocks.find((row) => row.id === args.where.id)!)
  )
  db.block.findMany.mockImplementation((args) =>
    resolved(
      blocks.filter(
        (row) =>
          (typeof args?.where?.typename !== 'string' ||
            row.typename === args.where.typename) &&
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
  db.customDomain.findMany.mockResolvedValue([])
  db.action.findMany.mockImplementation(() =>
    resolved(blocks.flatMap((block) => (block.action ? [block.action] : [])))
  )
  db.action.upsert.mockImplementation(({ where, create, update }) => {
    const block = blocks.find((block) => block.id === where.parentBlockId)!
    block.action = {
      ...(block.action ?? create),
      ...(block.action ? update : {}),
      updatedAt: new Date()
    } as NonNullable<Block['action']>
    revision++
    return resolved(block.action)
  })
  db.action.deleteMany.mockImplementation(({ where } = {}) => {
    const block = blocks.find((block) => block.id === where?.parentBlockId)
    if (!block?.action) return resolved({ count: 0 })
    block.action = null
    revision++
    return resolved({ count: 1 })
  })
  db.mcpEditOperation.findFirst.mockImplementation((args) =>
    resolved(
      operations.find(
        (row) =>
          row.id === args?.where?.id ||
          row.idempotencyKey === args?.where?.idempotencyKey
      )
    )
  )
  db.mcpEditEffect.create.mockImplementation((args) => {
    const effect = args.data as unknown as Record<string, unknown>
    effects.push(effect)
    return resolved(effect)
  })
  db.mcpEditEffect.findFirst.mockImplementation((args) =>
    resolved(
      effects.find(
        (effect) =>
          effect.operationId === args?.where?.operationId &&
          effect.kind === args?.where?.kind
      )
    )
  )
  db.block.findFirst.mockImplementation((args) =>
    resolved(
      blocks.find((row) => row.id === args?.where?.id && row.deletedAt === null)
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
    const saved = structuredClone({
      events,
      blocks,
      operations,
      history,
      activity,
      revision,
      effects,
      notice,
      journey: { ...journey }
    })
    try {
      return await (callback as (tx: PrismaClient) => Promise<unknown>)(db)
    } catch (error) {
      events = saved.events
      effects = saved.effects
      blocks = saved.blocks
      operations = saved.operations
      history = saved.history
      activity = saved.activity
      revision = saved.revision
      notice = saved.notice
      Object.assign(journey, saved.journey)
      throw error
    }
  })
  vi.mocked(postJson).mockImplementation(async (url) => {
    if (url.endsWith('/prepare')) return { permitId: randomUUID() }
    if (url.endsWith('/activity')) return { connectionIds: ['connection'] }
    return {}
  })
  db.mcpEditHistory.findFirst.mockImplementation((args) =>
    resolved(history.find((entry) => entry.id === args?.where?.id))
  )
  const handler = createJourneyEditHandler(
    {
      ...config,
      ...(media
        ? {
            media: {
              url: 'https://media.example/mcp/media-sources',
              internalSecret: config.internalSecret
            }
          }
        : {})
    },
    db,
    hooks
  )
  const readHandler = createJourneyReadHandler(config, db)
  const invokeRaw = async (
    request: ReadRequest,
    overrides: Record<string, unknown> = {},
    stage: 'read' | 'output' | 'authoring' = 'read',
    dataHash?: string,
    writerVersion = '2',
    withholdHistoryMedia = false
  ) => {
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
      ...(withholdHistoryMedia ? { withholdHistoryMedia: true } : {}),
      ...(stage === 'read' ? { authoringContractVersion: writerVersion } : {}),
      ...(stage === 'output' ? { outputHash: 'a'.repeat(64), dataHash } : {})
    })
    return (request.tool === 'journey_read' ? readHandler : handler)(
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
  const invoke = async (...args: Parameters<typeof invokeRaw>) => {
    args[0] = readRequest.parse(args[0])
    return invokeRaw(...args)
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
    activityOperations,
    journey,
    invoke,
    invokeRaw,
    edit,
    adminAiEditing: (enabled: boolean) => {
      journey.aiEditingEnabled = enabled
      journey.aiEditingGeneration++
      revision++
    },
    reread: async () => {
      const current = { ...journey, revision: { revision } }
      db.journey.findMany
        .mockResolvedValueOnce([current] as never)
        .mockResolvedValueOnce([current] as never)
      db.mcpReadExecution.findUniqueOrThrow.mockResolvedValue({
        status: 'prepared'
      } as never)
      db.mcpReadExecution.findMany.mockResolvedValue([])
      return invoke({
        tool: 'journey_read',
        input: { journeyId: 'journey', view: 'steps', stepIds: ['step'] }
      })
    },
    active: () => readJourneyActivity(db, 'journey', config, hooks.now),
    signal: (action: 'renew' | 'finish', activityId: string) =>
      signalJourneyActivity(
        db,
        {
          journeyId: 'journey',
          action,
          activityId,
          idempotencyKey: randomUUID()
        },
        {
          connectionId: 'connection',
          subject: 'alice',
          clientId: 'client',
          grantVersion: 1
        } as ReadCredential,
        1n,
        true,
        hooks.now
      ),
    state: () => ({
      events,
      blocks,
      operations,
      history,
      revision,
      effects,
      notice
    })
  }
}

describe('stale edit and undo recovery', () => {
  it('replays the exact key and old revision after an unconfirmed save despite a later human save', async () => {
    let loseResponse = true
    const { db, invoke, edit, state } = fixture({
      checkpoint: async (point) => {
        if (point !== 'after_commit' || !loseResponse) return
        loseResponse = false
        throw new Error('DEPENDENCY_UNAVAILABLE')
      }
    })
    const request = edit()
    expect((await invoke(request)).status).toBe(403)
    expect(state().operations).toHaveLength(1)
    const receipt = state().operations[0].result
    await db.block.update({
      where: { id: 'sibling' },
      data: { content: 'Human edit' }
    })
    const beforeReplay = structuredClone(state())
    const replayed = await invoke(request)
    expect(replayed.status).toBe(200)
    expect((await replayed.json()).data).toEqual(receipt)
    expect(state()).toEqual(beforeReplay)
  })

  it('rejects a stale edit after AI editing is turned off and on, then accepts a revalidated fresh retry', async () => {
    const { db, invoke, edit, state, adminAiEditing, reread } = fixture()
    const stale = edit()
    adminAiEditing(false)
    const disabled = structuredClone(state())
    expect((await invoke(stale)).status).toBe(403)
    expect(state()).toEqual(disabled)
    adminAiEditing(true)
    const before = structuredClone(state())
    expect(await (await invoke(stale)).json()).toMatchObject({
      data: { kind: 'operation_failure', code: 'REVISION_CONFLICT' }
    })
    expect(state()).toEqual(before)
    expect(db.block.update).not.toHaveBeenCalled()

    const response = await reread()
    expect(response.status).toBe(200)
    const { data: current } = await response.json()
    expect(current.revision).toBe('3')
    expect(current.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'text', content: 'Original' })
      ])
    )
    const retry = edit(undefined, current.revision)
    expect(retry.input).not.toHaveProperty(
      'idempotencyKey',
      (stale.input as EditInput).idempotencyKey
    )
    const saved = await invoke(retry)
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({
      data: { status: 'committed', committedRevision: '4' }
    })
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Changed'
    )
    expect(state().history).toHaveLength(1)
  })

  it.each(['sibling', 'text'])(
    'recovers Undo after a human save to %s while preserving conflicting fields and history',
    async (humanBlockId) => {
      const { db, invoke, edit, state, reread } = fixture()
      const { data: saved } = await (await invoke(edit())).json()
      await db.block.update({
        where: { id: humanBlockId },
        data: { content: 'Human edit' }
      })
      const undo = (expectedRevision: string): ReadRequest => ({
        tool: 'journey_undo',
        input: {
          journeyId: 'journey',
          entryId: saved.historyId,
          expectedRevision,
          idempotencyKey: randomUUID()
        }
      })
      const before = structuredClone(state())
      expect(
        await (await invoke(undo(saved.committedRevision))).json()
      ).toMatchObject({
        data: { kind: 'operation_failure', code: 'REVISION_CONFLICT' }
      })
      expect(state()).toEqual(before)
      const { data: current } = await (await reread()).json()
      expect(current.revision).toBe('3')
      expect(current.blocks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: humanBlockId, content: 'Human edit' })
        ])
      )
      const { data: history } = await (
        await invoke({
          tool: 'journey_history',
          input: { journeyId: 'journey' }
        })
      ).json()
      expect(history.revision).toBe(current.revision)
      expect(history.undoEntryId).toBe(saved.historyId)
      expect(history.entries).toEqual([
        expect.objectContaining({
          entryId: saved.historyId,
          eligible: humanBlockId === 'sibling'
        })
      ])

      const retried = await invoke(undo(history.revision))
      if (humanBlockId === 'text') {
        expect(await retried.json()).toMatchObject({
          data: { kind: 'operation_failure', code: 'HISTORY_CONFLICT' }
        })
        expect(state()).toEqual(before)
        return
      }
      expect(retried.status).toBe(200)
      expect(await retried.json()).toMatchObject({
        data: {
          status: 'committed',
          historyId: saved.historyId,
          historyAction: 'undo'
        }
      })
      expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
        'Original'
      )
      expect(state().blocks.find((row) => row.id === 'sibling')?.content).toBe(
        'Human edit'
      )
      expect(state().history).toEqual([
        expect.objectContaining({ id: saved.historyId, undone: true })
      ])
    }
  )

  it.each(['permission', 'generation', 'next entry'])(
    'rechecks %s when retrying a previously eligible Undo',
    async (change) => {
      const { journey, invoke, edit, state } = fixture()
      const { data: saved } = await (await invoke(edit())).json()
      const historyRequest: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const { data: history } = await (await invoke(historyRequest)).json()
      expect(history.undoEntryId).toBe(saved.historyId)
      expect(history.entries[0].eligible).toBe(true)
      if (change === 'permission') journey.team.userTeams = []
      if (change === 'next entry')
        await invoke(
          edit([
            { type: 'typography_set', blockId: 'sibling', content: 'New batch' }
          ])
        )
      const before = structuredClone(state())
      const response = await invoke(
        {
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            entryId: saved.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        },
        change === 'generation' ? { consentHistoryGeneration: 1 } : {}
      )
      if (change === 'permission') {
        expect(response.status).toBe(403)
        expect(await response.json()).toEqual({
          error: 'ACCESS_DENIED_OR_NOT_FOUND'
        })
      } else {
        expect(await response.json()).toMatchObject({
          data: {
            kind: 'operation_failure',
            code:
              change === 'generation'
                ? 'HISTORY_UNAVAILABLE'
                : 'HISTORY_CONFLICT'
          }
        })
      }
      expect(state()).toEqual(before)
    }
  )
})

async function savedImageEdit(
  change: 'set' | 'clear',
  hooks: JourneyEditHooks = {}
) {
  const current = fixture(hooks, true)
  const { db, invoke, edit } = current
  const image = {
    kind: 'image' as const,
    src: 'https://imagedelivery.net/account/asset/public',
    width: 800,
    height: 600,
    blurhash: 'trusted'
  }
  await db.block.create({
    data: {
      id: 'image',
      journeyId: 'journey',
      typename: 'ImageBlock',
      parentBlockId: 'card',
      parentOrder: 2,
      src: change === 'clear' ? image.src : null,
      width: image.width,
      height: image.height,
      blurhash: image.blurhash
    }
  })
  const source = { source: 'library' as const, id: 'asset' }
  vi.mocked(resolveEditMedia).mockResolvedValue({
    requiresMediaLibrary: false,
    website: false,
    sources: new Map([
      [mediaSourceKey(source), image],
      ['image', image]
    ])
  })
  const response = await invoke(
    edit([
      change === 'clear'
        ? { type: 'image_source_clear', block: { id: 'image' } }
        : { type: 'image_set', block: { id: 'image' }, source }
    ])
  )
  expect(response.status).toBe(200)
  const { data: receipt } = await response.json()
  return { ...current, receipt }
}

async function committedImageMove() {
  featureAuthority()
  const current = fixture({}, true)
  const { db, invoke, edit, state } = current
  await db.block.create({
    data: {
      id: 'source-image',
      journeyId: 'journey',
      typename: 'ImageBlock',
      parentBlockId: 'card',
      parentOrder: 2,
      src: 'https://imagedelivery.net/account/source/public'
    }
  })
  const source = { source: 'history' as const, blockId: 'source-image' }
  vi.mocked(resolveEditMedia).mockImplementation(async () => {
    const image = state().blocks.find(({ id }) => id === source.blockId)!
    if (!image.src) throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
    return {
      requiresMediaLibrary: true,
      website: false,
      sources: new Map([
        [
          mediaSourceKey(source),
          {
            kind: 'image',
            src: image.src,
            width: 800,
            height: 600,
            blurhash: 'trusted'
          }
        ]
      ])
    }
  })
  const request = edit([
    {
      type: 'block_add',
      card: { id: 'card' },
      key: 'destination',
      content: { kind: 'image' },
      placement: { position: 'end' }
    },
    { type: 'image_set', block: { local: 'destination' }, source },
    { type: 'image_source_clear', block: { id: source.blockId } }
  ])
  const saved = await invoke(request)
  expect(saved.status).toBe(200)
  const { data: receipt } = await saved.json()
  expect(receipt).toEqual(
    expect.objectContaining({ kind: 'historical_receipt' })
  )
  expect(state().blocks.find(({ id }) => id === source.blockId)?.src).toBeNull()
  expect(
    state().blocks.find(({ id }) => id === receipt.idMap.destination)?.src
  ).toBe('https://imagedelivery.net/account/source/public')
  return { ...current, request, receipt }
}

describe('dynamic draft and published edit owner', () => {
  beforeEach(() => vi.clearAllMocks())

  afterEach(() => vi.unstubAllGlobals())

  it.each([
    'full',
    'reversed evidence',
    'before commit',
    'after commit',
    'two images'
  ] as const)(
    'restores the Round 2 layout and replays redo without another save: %s',
    async (scenario) => {
      featureAuthority()
      let loseResponse = false
      let failMedia = false
      const { invoke, edit, state, db } = fixture(
        {
          checkpoint: async (point) => {
            if (point !== 'after_commit' || !loseResponse) return
            loseResponse = false
            throw new Error('DEPENDENCY_UNAVAILABLE')
          }
        },
        true
      )
      const upload = { source: 'upload' as const, jobId: randomUUID() }
      const unsplash = { source: 'unsplash' as const, id: 'controlled-photo' }
      const image = (src: string) => ({
        kind: 'image' as const,
        src,
        width: 800,
        height: 600,
        blurhash: 'trusted'
      })
      const images = new Map([
        [
          mediaSourceKey(upload),
          image('https://imagedelivery.net/account/upload/public')
        ],
        [
          mediaSourceKey(unsplash),
          image('https://images.unsplash.com/controlled-photo')
        ]
      ])
      const videos =
        scenario === 'two images'
          ? []
          : [
              {
                source: 'internal' as const,
                videoId: 'film',
                languageId: '529'
              },
              { source: 'mux' as const, videoId: 'ready-upload' },
              { source: 'youTube' as const, videoId: 'abcdefghijk' }
            ]
      vi.mocked(resolveEditMedia).mockImplementation(async () => {
        if (failMedia) {
          failMedia = false
          throw new Error('DEPENDENCY_UNAVAILABLE')
        }
        const sources = new Map<string, ReadyMedia>(images)
        for (const row of state().blocks) {
          if (row.typename !== 'ImageBlock' || !row.src) continue
          for (const source of ['existingImage', 'history'] as const)
            sources.set(
              mediaSourceKey({ source, blockId: row.id }),
              image(row.src)
            )
        }
        for (const source of videos)
          sources.set(mediaSourceKey(source), {
            kind: 'video',
            source: source.source,
            videoId: source.videoId,
            videoVariantLanguageId:
              source.source === 'internal' ? source.languageId : null,
            title: 'Controlled video',
            description: null,
            image: null,
            duration: 60,
            subtitleLanguageIds: [],
            subtitleStatus: 'ready'
          })
        return {
          sources:
            scenario === 'reversed evidence'
              ? new Map([...sources].reverse())
              : sources,
          requiresMediaLibrary: false,
          website: false,
          languageId: '529'
        }
      })
      const decide = vi.mocked(globalThis.fetch).getMockImplementation()!
      vi.mocked(globalThis.fetch).mockImplementation(async (url, options) =>
        url === config.authoringUrl
          ? decide(url, options)
          : Response.json({ data: { requiresMediaLibrary: false } })
      )
      const save = async (commands: EditInput['commands']) => {
        const response = await invoke(edit(commands))
        const result = await response.json()
        expect(response.status, JSON.stringify(result)).toBe(200)
        expect(result.data.kind).toBe('historical_receipt')
        return operationReceipt.parse(result.data)
      }
      await save([
        { type: 'typography_set', blockId: 'text', content: 'Saved smoke text' }
      ])
      const inventoryCommands: EditInput['commands'] = [
        {
          type: 'block_add',
          key: 'button',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: { kind: 'button', label: 'Continue' }
        },
        {
          type: 'block_add',
          key: 'spacer',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: { kind: 'spacer', spacing: 40 }
        },
        {
          type: 'block_add',
          key: 'poll',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: {
            kind: 'poll',
            options: [
              { key: 'yes', label: 'Yes' },
              { key: 'no', label: 'No' }
            ]
          }
        },
        {
          type: 'block_add',
          key: 'choices',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: {
            kind: 'multiselect',
            options: [
              { key: 'one', label: 'One' },
              { key: 'two', label: 'Two' }
            ]
          }
        },
        {
          type: 'block_add',
          key: 'response',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: { kind: 'response', label: 'Your response' }
        },
        ...['upload', 'unsplash'].map((key) => ({
          type: 'block_add' as const,
          key,
          card: { id: 'card' },
          placement: { position: 'end' as const },
          content: { kind: 'image' as const }
        })),
        ...videos.flatMap((source, index): EditInput['commands'] => [
          {
            type: 'step_add',
            key: `step_${index}`,
            cardKey: `card_${index}`,
            placement: { position: 'end' },
            content: [{ key: `video_${index}`, content: { kind: 'video' } }]
          },
          {
            type: 'video_source_set',
            block: { local: `video_${index}` },
            source
          }
        ])
      ]
      const inventory = await save(
        scenario === 'two images'
          ? inventoryCommands.filter(
              (command) =>
                'key' in command && ['upload', 'unsplash'].includes(command.key)
            )
          : inventoryCommands
      )
      await save([
        {
          type: 'image_set',
          block: { id: inventory.idMap.upload },
          source: upload,
          alt: 'Uploaded image'
        },
        {
          type: 'image_set',
          block: { id: inventory.idMap.unsplash },
          source: unsplash,
          alt: 'Unsplash image'
        }
      ])
      const liveLayout = () =>
        structuredClone(
          state().blocks.filter(({ deletedAt }) => deletedAt === null)
        )
      const readLayout = async () => {
        const revision = await db.journeyRevision.findUnique({
          where: { journeyId: 'journey' }
        })
        expect(revision?.revision).toBe(state().revision)
        return structuredClone(
          await db.block.findMany({
            where: { journeyId: 'journey', deletedAt: null }
          })
        )
      }
      const before = liveLayout()
      const beforeRead = await readLayout()
      const duplicated = await save([
        {
          type: 'block_duplicate',
          source: { id: 'text' },
          key: 'text_copy',
          placement: { position: 'after', anchor: { id: 'text' } }
        },
        {
          type: 'step_duplicate',
          source: { id: 'step' },
          key: 'step_copy',
          placement: { position: 'after', anchor: { id: 'step' } }
        }
      ])
      const after = liveLayout()
      for (const mapping of duplicated.duplicateMaps?.step_copy ?? []) {
        const source = after.find(({ id }) => id === mapping.sourceId)!
        const copy = after.find(({ id }) => id === mapping.blockId)!
        expect(copy.typename).toBe(source.typename)
        if (source.typename === 'StepBlock') continue
        expect(copy).toMatchObject({
          parentBlockId: duplicated.duplicateMaps?.step_copy.find(
            ({ sourceId }) => sourceId === source.parentBlockId
          )?.blockId,
          parentOrder: source.parentOrder,
          content: source.content,
          label: source.label,
          src: source.src,
          alt: source.alt
        })
      }
      const afterRead = await readLayout()
      const siblings = (parentBlockId: string | null) =>
        liveLayout()
          .filter((row) => row.parentBlockId === parentBlockId)
          .sort((a, b) => a.parentOrder! - b.parentOrder!)
          .map(({ id }) => id)
      expect(siblings(null)).toEqual([
        'step',
        duplicated.idMap.step_copy,
        ...videos.map((_, index) => inventory.idMap[`step_${index}`])
      ])
      expect(siblings('card').slice(0, 3)).toEqual([
        'text',
        duplicated.idMap.text_copy,
        'sibling'
      ])
      const history = async () => {
        const response = await invoke({
          tool: 'journey_history',
          input: { journeyId: 'journey' }
        })
        expect(response.status).toBe(200)
        return historyResult.parse((await response.json()).data)
      }
      for (const tool of ['journey_undo', 'journey_redo'] as const) {
        const description = await history()
        const entryId =
          tool === 'journey_undo'
            ? description.undoEntryId
            : description.redoEntryId
        expect(entryId).toBe(duplicated.historyId)
        if (!entryId) throw new Error('Missing next history entry')
        const request: Extract<
          ReadRequest,
          { tool: 'journey_undo' | 'journey_redo' }
        > = {
          tool,
          input: {
            journeyId: 'journey',
            expectedRevision: description.revision,
            entryId,
            idempotencyKey: randomUUID()
          }
        }
        if (
          tool === 'journey_redo' &&
          ['before commit', 'after commit'].includes(scenario)
        ) {
          failMedia = scenario === 'before commit'
          loseResponse = scenario === 'after commit'
          const beforeAttempt = structuredClone(state())
          const failed = await invoke(request)
          expect(failed.status).toBe(403)
          expect(await failed.json()).toEqual({
            error: 'DEPENDENCY_UNAVAILABLE'
          })
          expect(await readLayout()).toEqual(
            scenario === 'before commit' ? beforeRead : afterRead
          )
          if (scenario === 'before commit')
            expect(state()).toEqual(beforeAttempt)
          else
            expect(state().operations).toHaveLength(
              beforeAttempt.operations.length + 1
            )
        }
        const response = await invoke(request)
        const result = await response.json()
        expect(response.status, JSON.stringify(result)).toBe(200)
        expect(result.data).toMatchObject({
          kind: 'historical_receipt',
          historyAction: tool === 'journey_undo' ? 'undo' : 'redo'
        })
        expect(liveLayout()).toEqual(tool === 'journey_undo' ? before : after)
        expect(await readLayout()).toEqual(
          tool === 'journey_undo' ? beforeRead : afterRead
        )
        expect(
          state()
            .events.map(({ kind }) => kind)
            .slice(-2)
        ).toEqual(tool === 'journey_undo' ? ['edit', 'undo'] : ['undo', 'redo'])
        const committed = structuredClone(state())
        const replay = await invoke(request)
        expect(await replay.json()).toEqual(result)
        expect(state()).toEqual(committed)
        expect(
          (await invoke(request, {}, 'output', fingerprint(result.data))).status
        ).toBe(200)
        expect(state()).toEqual(committed)
      }
    }
  )

  it('saves the chosen catalog language ID with translated content in one batch', async () => {
    const { db, journey, invoke, edit, state } = fixture()
    Object.assign(journey, { languageId: '529' })
    db.journey.update.mockImplementation(({ data }) => {
      Object.assign(journey, data)
      return resolved(journey)
    })
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        Response.json({ data: { language: { id: '21028', bcp47: 'ar' } } })
      )
    )

    const response = await invoke(
      edit([
        { type: 'journey_details_set', languageId: '21028' },
        { type: 'typography_set', blockId: 'text', content: 'مرحبا' }
      ])
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: { kind: 'historical_receipt' }
    })
    expect(journey).toMatchObject({ languageId: '21028' })
    expect(state().blocks.find(({ id }) => id === 'text')?.content).toBe(
      'مرحبا'
    )
    expect(state().operations).toHaveLength(1)
    expect(state().history).toHaveLength(1)
  })

  it.each(['phone', 'sms'] as const)(
    'rejects invalid %s batches without changing journey state or revision',
    async (kind) => {
      const { invokeRaw, edit, state } = fixture()
      state().blocks.find((block) => block.id === 'sibling')!.typename =
        'ButtonBlock'
      state().blocks.find((block) => block.id === 'sibling')!.submitEnabled =
        false
      const before = structuredClone(state())
      for (const destination of [
        { phone: '+1555555555555555', countryCode: 'US' },
        { phone: '+15555555555', countryCode: 'ZZ' },
        { phone: '+12', countryCode: 'US' }
      ]) {
        const response = await invokeRaw(
          edit([
            { type: 'typography_set', blockId: 'text', content: 'Batch edit' },
            {
              type: 'action_set',
              block: { id: 'sibling' },
              action: { kind, ...destination }
            }
          ])
        )
        expect(response.status).toBe(403)
        expect(await response.json()).toEqual({
          error: 'ACCESS_DENIED_OR_NOT_FOUND'
        })
        expect(state()).toEqual(before)
      }
    }
  )

  it.each(['phone', 'sms'] as const)(
    'commits a valid %s destination and preserves it during unrelated edits',
    async (kind) => {
      const { invoke, edit, state } = fixture()
      state().blocks.find((block) => block.id === 'sibling')!.typename =
        'ButtonBlock'
      state().blocks.find((block) => block.id === 'sibling')!.submitEnabled =
        false
      const phone = '+1 (555) 555-5555'
      const response = await invoke(
        edit([
          {
            type: 'action_set',
            block: { id: 'sibling' },
            action: { kind, phone, countryCode: 'US' }
          }
        ])
      )
      expect(response.status).toBe(200)
      const action = state().blocks.find(
        (block) => block.id === 'sibling'
      )!.action
      expect(action).toMatchObject({
        phone,
        countryCode: 'US',
        contactAction: kind === 'sms' ? 'text' : 'call'
      })
      const revision = state().revision
      expect(revision).toBeGreaterThan(1n)
      expect((await invoke(edit())).status).toBe(200)
      expect(
        state().blocks.find((block) => block.id === 'sibling')!.action
      ).toEqual(action)
      expect(state().revision).toBeGreaterThan(revision)
    }
  )

  it('captures one committed edit attributed to the authenticated creator and owning team', async () => {
    const { invoke, edit, state } = fixture()
    expect((await invoke(edit())).status).toBe(200)
    expect(state().events).toEqual([
      {
        id: expect.any(String),
        creatorId: 'alice',
        journeyId: 'journey',
        teamId: 'team',
        source: 'mcp',
        kind: 'edit',
        occurredAt: new Date('2026-12-16T00:00:00Z')
      }
    ])
  })

  it('captures five changed existing blocks, excludes an unchanged control and captures one undo', async () => {
    const { invoke, edit, state } = fixture()
    const sibling = state().blocks.find((block) => block.id === 'sibling')!
    state().blocks.push(
      ...['third', 'fourth', 'fifth', 'unchanged'].map((id, index) => ({
        ...sibling,
        id,
        parentOrder: index + 2
      }))
    )
    state().blocks.find((block) => block.id === 'unchanged')!.content =
      'Control'
    const request = edit([
      ...['text', 'sibling', 'third', 'fourth', 'fifth'].map((blockId) => ({
        type: 'typography_set' as const,
        blockId,
        content: 'Authored edit'
      })),
      { type: 'typography_set', blockId: 'unchanged', content: 'Control' }
    ])
    const response = await invoke(request)
    expect(response.status).toBe(200)
    const receipt = (await response.json()).data
    expect(state().events).toHaveLength(5)
    expect(new Set(state().events.map(({ id }) => id)).size).toBe(5)
    expect((await (await invoke(request)).json()).data).toEqual(receipt)
    expect(state().events).toHaveLength(5)
    const undo: ReadRequest = {
      tool: 'journey_undo',
      input: {
        journeyId: 'journey',
        entryId: receipt.historyId,
        expectedRevision: state().revision.toString(),
        idempotencyKey: randomUUID()
      }
    }
    expect((await invoke(undo)).status).toBe(200)
    expect(state().events).toHaveLength(6)
    expect(state().events.at(-1)?.kind).toBe('undo')
    expect((await invoke(undo)).status).toBe(200)
    expect(state().events).toHaveLength(6)
  })

  it('snapshots team ownership and rejects client-supplied attribution and source', async () => {
    const { journey, invoke, edit, state } = fixture()
    const request = edit()
    const forged = {
      ...request,
      input: {
        ...request.input,
        source: 'admin',
        creatorId: 'mallory',
        teamId: 'foreign'
      }
    }
    await expect(invoke(forged as ReadRequest)).rejects.toThrow(
      'Unrecognized keys'
    )
    expect(state().events).toHaveLength(0)
    expect((await invoke(request)).status).toBe(200)
    journey.teamId = 'new-team'
    expect(
      (
        await invoke(
          edit([
            {
              type: 'typography_set',
              blockId: 'text',
              content: 'Moved team edit'
            }
          ])
        )
      ).status
    ).toBe(200)
    expect(
      state().events.map(({ creatorId, source, teamId }) => ({
        creatorId,
        source,
        teamId
      }))
    ).toEqual([
      { creatorId: 'alice', source: 'mcp', teamId: 'team' },
      { creatorId: 'alice', source: 'mcp', teamId: 'new-team' }
    ])
  })

  it('preserves the exact receipt and events on replay without accepting an Admin key', async () => {
    const { db, invoke, edit, state } = fixture()
    const request = edit()
    const first = await invoke(request)
    expect(first.status).toBe(200)
    const receipt = (await first.json()).data
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Changed'
    )
    const committed = structuredClone(state())
    const replay = await invoke(request)
    expect(replay.status).toBe(200)
    expect((await replay.json()).data).toEqual(receipt)
    expect(state().operations).toHaveLength(1)
    expect(state().events).toHaveLength(1)
    expect(state()).toEqual(committed)
    expect(db.journeyAdminAction.createMany).not.toHaveBeenCalled()
  })

  it('replays a sole Button edit without writing its inferred default again', async () => {
    const { db, invoke, edit, state } = fixture()
    const request = edit([
      {
        type: 'step_add',
        key: 'source',
        cardKey: 'source_card',
        placement: { position: 'end' },
        content: [{ key: 'continue', content: { kind: 'button' } }]
      },
      {
        type: 'action_set',
        block: { local: 'continue' },
        action: { kind: 'step', destination: { id: 'step' } }
      }
    ])
    const first = await invoke(request)
    expect(first.status).toBe(200)
    const receipt = (await first.json()).data
    expect(
      state().blocks.find((block) => block.id === receipt.idMap.source)
        ?.nextBlockId
    ).toBe('step')
    expect(db.action.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { parentBlockId: receipt.idMap.continue },
        create: expect.objectContaining({ blockId: 'step' })
      })
    )
    const committed = structuredClone(state())
    const writes = db.block.update.mock.calls.length
    const replay = await invoke(request)
    expect(replay.status).toBe(200)
    expect((await replay.json()).data).toEqual(receipt)
    expect(state()).toEqual(committed)
    expect(db.block.update).toHaveBeenCalledTimes(writes)
    expect(db.action.upsert).toHaveBeenCalledTimes(1)
  })

  it('captures changed commands across saves and excludes a new no-op', async () => {
    const { invoke, edit, state } = fixture()
    expect(
      (
        await invoke(
          edit([
            { type: 'typography_set', blockId: 'text', content: 'First' },
            { type: 'typography_set', blockId: 'sibling', content: 'Second' }
          ])
        )
      ).status
    ).toBe(200)
    expect(state().events).toHaveLength(2)
    expect((await invoke(edit())).status).toBe(200)
    expect(state().events).toHaveLength(3)
    const revision = state().revision
    expect((await invoke(edit())).status).toBe(200)
    expect(state().events).toHaveLength(3)
    expect(state().revision).toBe(revision)
  })

  it('captures three authored blocks and a later update without counting retries', async () => {
    const { invoke, edit, state } = fixture()
    const result = await invoke(
      edit(
        ['one', 'two', 'three'].map((key) => ({
          type: 'block_add' as const,
          key,
          card: { id: 'card' },
          placement: { position: 'end' as const },
          content: { kind: 'typography' as const, content: key }
        }))
      )
    )
    expect(result.status).toBe(200)
    const { data: receipt } = await result.json()
    expect(state().events).toHaveLength(3)
    const update = edit([
      { type: 'typography_set', blockId: receipt.idMap.one, content: 'Updated' }
    ])
    expect((await invoke(update)).status).toBe(200)
    expect(state().events).toHaveLength(4)
    await invoke(update)
    expect(state().events).toHaveLength(4)
    expect(
      (
        await invoke(
          edit([
            {
              type: 'typography_set',
              blockId: receipt.idMap.one,
              content: 'Updated'
            }
          ])
        )
      ).status
    ).toBe(200)
    expect(state().events).toHaveLength(4)
  })

  it('captures explicit nested children, excludes generated wrappers and counts undo and redo once', async () => {
    const { invoke, edit, state } = fixture()
    const response = await invoke(
      edit([
        {
          type: 'step_add',
          key: 'new_step',
          cardKey: 'new_card',
          placement: { position: 'end' },
          content: [
            {
              key: 'heading',
              content: { kind: 'typography', content: 'Title' }
            },
            { key: 'button', content: { kind: 'button', label: 'Continue' } }
          ]
        }
      ])
    )
    expect(response.status).toBe(200)
    expect(state().events).toHaveLength(3)
    const { data } = await response.json()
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
    expect(state().events).toHaveLength(4)
    expect(
      (
        await invoke({
          tool: 'journey_redo',
          input: {
            journeyId: 'journey',
            entryId: data.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(200)
    expect(state().events).toHaveLength(5)
  })

  it('saves five authored actions with child options and icons, replays without events and restores the same IDs', async () => {
    const { invoke, edit, state } = fixture()
    const request = edit([
      { type: 'typography_set', blockId: 'text', content: 'Original' },
      {
        type: 'block_add',
        key: 'poll',
        card: { id: 'card' },
        placement: { position: 'end' },
        content: {
          kind: 'poll',
          options: [
            { key: 'yes', label: 'Yes' },
            { key: 'no', label: 'No' }
          ]
        }
      },
      {
        type: 'block_add',
        key: 'button',
        cardId: 'card',
        placement: { position: 'end' },
        block: {
          kind: 'button',
          label: 'Continue',
          startIcon: { name: 'ArrowForwardRounded' }
        }
      }
    ])
    const response = await invoke(request)
    expect(response.status).toBe(200)
    const receipt = (await response.json()).data
    expect(state().events).toHaveLength(5)
    expect(
      receipt.changedFields.map(({ blockId }: { blockId: string }) => blockId)
    ).not.toContain('text')
    const ids = [
      'poll',
      'yes',
      'no',
      'button',
      'button.startIcon',
      'button.endIcon'
    ].map((key) => receipt.idMap[key])
    expect(new Set(ids).size).toBe(6)
    expect(
      state().blocks.find(({ id }) => id === receipt.idMap.yes)
    ).toMatchObject({ label: 'Yes', parentBlockId: receipt.idMap.poll })
    expect(
      state().blocks.find(({ id }) => id === receipt.idMap['button.startIcon'])
    ).toMatchObject({ name: 'ArrowForwardRounded' })
    expect(
      state().blocks.find(({ id }) => id === receipt.idMap['button.endIcon'])
    ).toMatchObject({ name: null })
    expect((await (await invoke(request)).json()).data).toEqual(receipt)
    expect(state().events).toHaveLength(5)
    expect(state().operations).toHaveLength(1)
    expect(state().history).toHaveLength(1)
    for (const tool of ['journey_undo', 'journey_redo'] as const) {
      const restoration: ReadRequest = {
        tool,
        input: {
          journeyId: 'journey',
          entryId: receipt.historyId,
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID()
        }
      }
      expect((await invoke(restoration)).status).toBe(200)
      expect(
        state().blocks.filter(
          ({ id, deletedAt }) => ids.includes(id) && deletedAt === null
        )
      ).toHaveLength(tool === 'journey_undo' ? 0 : 6)
      expect(state().events).toHaveLength(tool === 'journey_undo' ? 6 : 7)
      expect((await invoke(restoration)).status).toBe(200)
      expect(state().events).toHaveLength(tool === 'journey_undo' ? 6 : 7)
    }
  })

  it('saves a mixed no-op and authored change without legacy increments', async () => {
    const { invoke, edit, state } = fixture()
    expect(
      (
        await invoke(
          edit([
            { type: 'typography_set', blockId: 'text', content: 'Original' },
            { type: 'typography_set', blockId: 'sibling', content: 'Changed' }
          ])
        )
      ).status
    ).toBe(200)
    expect(state().events).toHaveLength(1)
  })

  it('captures compound creation once and excludes the existing default', async () => {
    const { invoke, edit, state } = fixture()
    const response = await invoke(
      edit([
        {
          type: 'block_add',
          key: 'new_button',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: { kind: 'button', label: 'Continue' }
        },
        { type: 'button_set', blockId: '$new_button', color: 'primary' }
      ])
    )
    expect(response.status).toBe(200)
    expect(state().events).toHaveLength(1)
  })

  it.each([false, true])(
    'saves an explicitly blank default icon on the legacy button path, mixed structural batch: %s',
    async (mixed) => {
      const { invoke, edit, state } = fixture()
      const commands: EditInput['commands'] = [
        {
          type: 'block_add',
          key: 'button',
          cardId: 'card',
          placement: { position: 'end' },
          block: {
            kind: 'button',
            label: 'Continue',
            startIcon: { name: null }
          }
        }
      ]
      if (mixed)
        commands.push({
          type: 'step_position_set',
          step: { id: 'step' },
          x: 10,
          y: 20
        })
      const response = await invoke(edit(commands))
      expect(response.status).toBe(200)
      expect(state().events).toHaveLength(mixed ? 2 : 1)
    }
  )

  it('denies read-only work without saving content or legacy totals', async () => {
    const { invoke, edit, state, active } = fixture()
    expect(
      (await invoke(edit(), { mode: 'view', scope: 'journeys:view' })).status
    ).toBe(403)
    expect(state().events).toHaveLength(0)
    expect(await active()).toBe(false)
  })

  it('rolls back content and receipts on failure without legacy writes', async () => {
    const { invoke, edit, state, active } = fixture({
      checkpoint: async (point) => {
        if (point === 'after_receipt') throw new Error('Controlled failure')
      }
    })
    expect((await invoke(edit())).status).toBe(403)
    expect(state().events).toHaveLength(0)
    expect(state().revision).toBe(1n)
    expect(state().operations).toHaveLength(0)
    expect(await active()).toBe(false)
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Original'
    )
  })

  it('rolls back the content when event persistence fails', async () => {
    const { db, invoke, edit, state } = fixture()
    db.journeyEditEvent.createMany.mockRejectedValueOnce(
      new Error('Controlled persistence failure')
    )
    expect((await invoke(edit())).status).toBe(403)
    expect(state().events).toHaveLength(0)
    expect(state().operations).toHaveLength(0)
    expect(state().history).toHaveLength(0)
    expect(state().blocks.find((block) => block.id === 'text')?.content).toBe(
      'Original'
    )
  })

  it.each(
    (['after_child', 'after_history', 'before_commit'] as const).flatMap(
      (checkpoint) => [false, true].map((mixed) => ({ checkpoint, mixed }))
    )
  )(
    'rolls back created children and every saved outcome at $checkpoint, mixed batch: $mixed',
    async ({ checkpoint, mixed }) => {
      const { journey, invoke, edit, state, active } = fixture({
        now: () => new Date('2026-12-18T00:00:00Z'),
        checkpoint: async (point) => {
          if (point === checkpoint) throw new Error('Controlled child rollback')
        }
      })
      journey.status = 'published'
      const before = structuredClone(state())
      const commands: EditInput['commands'] = [
        {
          type: 'block_add',
          key: 'button',
          cardId: 'card',
          placement: { position: 'end' },
          block: {
            kind: 'button',
            label: 'Continue',
            startIcon: { name: 'ArrowForwardRounded' }
          }
        }
      ]
      if (mixed)
        commands.push({
          type: 'step_add',
          key: 'new_step',
          cardKey: 'new_card',
          placement: { position: 'end' }
        })
      expect((await invoke(edit(commands))).status).toBe(403)
      expect(state()).toEqual(before)
      expect(await active()).toBe(false)
    }
  )

  it.each([false, true])(
    'rolls back a history restoration and its event and receipt, structural: %s',
    async (structural) => {
      let fail = false
      const { journey, invoke, edit, state } = fixture({
        checkpoint: async (point) => {
          if (fail && point === 'before_commit')
            throw new Error('Controlled history rollback')
        }
      })
      journey.status = 'published'
      const request = structural
        ? edit([
            { type: 'step_position_set', step: { id: 'step' }, x: 100, y: 200 }
          ])
        : edit()
      const response = await invoke(request)
      expect(response.status).toBe(200)
      const receipt = (await response.json()).data
      const before = structuredClone(state())
      fail = true
      expect(
        (
          await invoke({
            tool: 'journey_undo',
            input: {
              journeyId: 'journey',
              expectedRevision: state().revision.toString(),
              entryId: receipt.historyId,
              idempotencyKey: randomUUID()
            }
          })
        ).status
      ).toBe(403)
      expect(state()).toEqual(before)
    }
  )

  it('retains a committed save and receipt when response processing later fails', async () => {
    const { invoke, edit, state } = fixture({
      checkpoint: async (point) => {
        if (point === 'after_commit')
          throw new Error('Controlled response failure')
      }
    })
    const request = edit()
    expect((await invoke(request)).status).toBe(403)
    expect(state().operations).toHaveLength(1)
    expect(state().events).toHaveLength(1)
    await invoke(request)
    expect(state().events).toHaveLength(1)
  })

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
    expect(
      (
        await invoke({
          tool: 'journey_redo',
          input: {
            journeyId: 'journey',
            entryId: data.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(200)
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

  it.each([
    { cover: false, parentOrder: 0, fullscreen: true },
    { cover: false, parentOrder: 0, fullscreen: false },
    { cover: true, parentOrder: null, fullscreen: false },
    { cover: true, parentOrder: 0, fullscreen: false }
  ])(
    'rechecks foreground composition on spacer redo, cover: $cover, order: $parentOrder, fullscreen: $fullscreen',
    async ({ cover, parentOrder, fullscreen }) => {
      const { db, invoke, edit, state } = fixture()
      await db.block.update({
        where: { id: 'sibling' },
        data: { deletedAt: new Date() }
      })
      await db.block.update({
        where: { id: 'card' },
        data: { fullscreen }
      })
      const added = await invoke(
        edit([
          {
            type: 'block_add',
            key: 'spacer',
            cardId: 'card',
            placement: { position: 'end' },
            block: { kind: 'spacer' }
          }
        ])
      )
      expect(added.status).toBe(200)
      const { data: saved } = await added.json()
      const historyRequest = (
        tool: 'journey_undo' | 'journey_redo'
      ): ReadRequest => ({
        tool,
        input: {
          journeyId: 'journey',
          entryId: saved.historyId,
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID()
        }
      })
      expect((await invoke(historyRequest('journey_undo'))).status).toBe(200)
      await db.block.update({
        where: { id: 'text' },
        data: { deletedAt: new Date() }
      })
      await db.block.create({
        data: {
          id: 'human-video',
          journeyId: 'journey',
          typename: 'VideoBlock',
          parentBlockId: 'card',
          parentOrder
        }
      })
      if (cover)
        await db.block.update({
          where: { id: 'card' },
          data: { coverBlockId: 'human-video' }
        })
      const before = structuredClone(state())
      const redone = await invoke(historyRequest('journey_redo'))
      expect(redone.status).toBe(200)
      if (!cover) {
        expect(await redone.json()).toMatchObject({
          data: { code: 'HISTORY_CONFLICT' }
        })
        expect(state()).toEqual(before)
        const description = await invoke({
          tool: 'journey_history',
          input: { journeyId: 'journey' }
        })
        expect(await description.json()).toMatchObject({
          data: { undoEntryId: null, redoEntryId: saved.historyId }
        })
        return
      }
      expect(
        state().blocks.find(({ id }) => id === saved.idMap.spacer)
      ).toMatchObject({ deletedAt: null, parentOrder: 1 })
      expect(state().history[0].undone).toBe(false)
      expect(state().revision).toBeGreaterThan(before.revision)
    }
  )

  it.each([false, true])(
    'rechecks structural spacer redo after an ordered video cover is cleared: %s',
    async (clearCover) => {
      const { db, invoke, edit, state } = fixture()
      await db.block.update({
        where: { id: 'sibling' },
        data: { deletedAt: new Date() }
      })
      await db.block.update({
        where: { id: 'text' },
        data: { typename: 'VideoBlock', content: null }
      })
      await db.block.update({
        where: { id: 'card' },
        data: { coverBlockId: 'text', fullscreen: false }
      })
      const added = await invoke(
        edit([
          {
            type: 'block_add',
            key: 'spacer',
            card: { id: 'card' },
            placement: { position: 'end' },
            content: { kind: 'spacer' }
          }
        ])
      )
      expect(added.status).toBe(200)
      const { data: saved } = await added.json()
      expect(state().history[0].changes).toMatchObject([
        { type: 'structure_restore' }
      ])
      const historyRequest = (
        tool: 'journey_undo' | 'journey_redo'
      ): ReadRequest => ({
        tool,
        input: {
          journeyId: 'journey',
          entryId: saved.historyId,
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID()
        }
      })
      expect((await invoke(historyRequest('journey_undo'))).status).toBe(200)
      if (clearCover)
        await db.block.update({
          where: { id: 'card' },
          data: { coverBlockId: null }
        })
      const before = structuredClone(state())
      const redone = await invoke(historyRequest('journey_redo'))
      expect(redone.status).toBe(200)
      if (clearCover) {
        expect(await redone.json()).toMatchObject({
          data: { code: 'HISTORY_CONFLICT' }
        })
        expect(state()).toEqual(before)
        const description = await invoke({
          tool: 'journey_history',
          input: { journeyId: 'journey' }
        })
        expect(await description.json()).toMatchObject({
          data: { undoEntryId: null, redoEntryId: saved.historyId }
        })
        return
      }
      expect(
        state().blocks.find(({ id }) => id === saved.idMap.spacer)
      ).toMatchObject({ deletedAt: null, parentOrder: 1 })
      expect(state().blocks.find(({ id }) => id === 'text')).toEqual(
        before.blocks.find(({ id }) => id === 'text')
      )
      expect(state().history[0].undone).toBe(false)
      expect(state().revision).toBe(before.revision + 1n)
    }
  )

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

  it.each(gatedFeatures)(
    'denies direct %s changes when disabled after planning without saving the mixed batch',
    async (feature) => {
      const authority = featureAuthority()
      const { invoke, edit, state } = fixture({
        checkpoint: async (point) => {
          if (point === 'after_accept') authority.disabled.add(feature)
        }
      })
      const before = structuredClone(state())
      const commands: EditInput['commands'] = [
        { type: 'typography_set', blockId: 'text', content: 'Mixed edit' },
        gatedCommand(feature)
      ]
      const response = await invoke(edit(commands))
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({
        error: 'ACCESS_DENIED_OR_NOT_FOUND'
      })
      expect(
        authority.requests.map(({ phase, features }) => ({ phase, features }))
      ).toEqual([
        { phase: 'planning', features: [feature] },
        { phase: 'commit', features: [feature] }
      ])
      expect(state()).toEqual(before)
      expect((await invoke(edit())).status).toBe(200)
      expect(state().operations).toHaveLength(1)
      expect(state().history).toHaveLength(1)
      expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
        'Changed'
      )
    }
  )

  describe.each(gatedFeatures)('%s structural descendants', (feature) => {
    it.each(['existing', 'same-batch'] as const)(
      'denies copying %s gated descendants at commit and succeeds with the flag available',
      async (source) => {
        const authority = featureAuthority()
        let disableAtCommit = true
        const { invoke, edit, state } = fixture({
          checkpoint: async (point) => {
            if (point === 'after_accept' && disableAtCommit)
              authority.disabled.add(feature)
          }
        })
        const card = state().blocks.find((row) => row.id === 'card')!
        if (feature === 'aiChatEditor') card.showAssistant = true
        else card.eventLabel = 'custom1'
        const commands: EditInput['commands'] = [
          ...(source === 'same-batch'
            ? [
                {
                  type: 'step_duplicate' as const,
                  source: { id: 'step' },
                  key: 'new_step',
                  placement: { position: 'end' as const }
                }
              ]
            : []),
          {
            type: 'step_duplicate',
            source:
              source === 'existing' ? { id: 'step' } : { local: 'new_step' },
            key: 'copy',
            placement: { position: 'end' }
          }
        ]
        const before = structuredClone(state())
        expect((await invoke(edit(commands))).status).toBe(403)
        expect(
          authority.requests.map(({ phase, features }) => ({ phase, features }))
        ).toEqual([
          { phase: 'planning', features: [feature] },
          { phase: 'commit', features: [feature] }
        ])
        expect(state()).toEqual(before)
        disableAtCommit = false
        authority.disabled.clear()
        const response = await invoke(edit(commands))
        expect(response.status).toBe(200)
        const { data } = await response.json()
        expect(data.kind).toBe('historical_receipt')
        const sourceCardId =
          source === 'existing'
            ? 'card'
            : data.duplicateMaps.new_step.find(
                (mapping: { sourceId: string; blockId: string }) =>
                  mapping.sourceId === 'card'
              ).blockId
        expect(
          state().blocks.find(
            (row) => row.id === data.duplicateIdMap[sourceCardId]
          )
        ).toMatchObject(
          feature === 'aiChatEditor'
            ? { showAssistant: true }
            : { eventLabel: 'custom1' }
        )
        expect(state().operations).toHaveLength(1)
        expect(state().history).toHaveLength(1)
        authority.disabled.add(feature)
        expect((await invoke(edit())).status).toBe(200)
      }
    )

    it.each(['undo', 'redo'] as const)(
      'classifies retained structural %s and denies restoration after the flag is disabled',
      async (direction) => {
        const authority = featureAuthority()
        let disableAtCommit = false
        const { invoke, edit, state } = fixture({
          checkpoint: async (point) => {
            if (point === 'after_accept' && disableAtCommit)
              authority.disabled.add(feature)
          }
        })
        const card = state().blocks.find((row) => row.id === 'card')!
        if (feature === 'aiChatEditor') card.showAssistant = true
        else card.eventLabel = 'custom1'
        const response = await invoke(
          edit([
            direction === 'undo'
              ? { type: 'step_remove', step: { id: 'step' } }
              : {
                  type: 'step_duplicate',
                  source: { id: 'step' },
                  key: 'copy',
                  placement: { position: 'end' }
                }
          ])
        )
        expect(response.status).toBe(200)
        const { data: receipt } = await response.json()
        const restore = (
          tool: 'journey_undo' | 'journey_redo'
        ): ReadRequest => ({
          tool,
          input: {
            journeyId: 'journey',
            entryId: receipt.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
        if (direction === 'redo')
          expect((await invoke(restore('journey_undo'))).status).toBe(200)
        const before = structuredClone(state())
        authority.disabled.add(feature)
        const history = await invoke({
          tool: 'journey_history',
          input: { journeyId: 'journey' }
        })
        expect(history.status).toBe(200)
        const { data: description } = await history.json()
        expect(description.entries).toEqual([
          expect.objectContaining({
            entryId: receipt.historyId,
            label: 'Structure edit',
            state: direction,
            eligible: true,
            requiredFeatures: [feature]
          })
        ])
        expect(state()).toEqual(before)
        const tool = direction === 'undo' ? 'journey_undo' : 'journey_redo'
        expect((await invoke(restore(tool))).status).toBe(403)
        expect(state()).toEqual(before)
        authority.disabled.clear()
        authority.requests.length = 0
        disableAtCommit = true
        expect((await invoke(restore(tool))).status).toBe(403)
        expect(
          authority.requests.map(({ phase, features }) => ({ phase, features }))
        ).toEqual([
          { phase: 'planning', features: [feature] },
          { phase: 'commit', features: [feature] }
        ])
        expect(state()).toEqual(before)
        disableAtCommit = false
        authority.disabled.clear()
        const restored = await invoke(restore(tool))
        expect(restored.status).toBe(200)
        expect((await restored.json()).data).toMatchObject({
          kind: 'historical_receipt',
          historyId: receipt.historyId,
          historyAction: direction
        })
        expect(state().revision).toBeGreaterThan(before.revision)
        expect(state().history).toHaveLength(1)
        expect(state().history[0].undone).toBe(direction === 'undo')
        const restoredCardId =
          direction === 'undo' ? 'card' : receipt.duplicateIdMap.card
        expect(
          state().blocks.find((row) => row.id === restoredCardId)
        ).toMatchObject({
          deletedAt: null,
          ...(feature === 'aiChatEditor'
            ? { showAssistant: true }
            : { eventLabel: 'custom1' })
        })
        authority.disabled.add(feature)
        expect((await invoke(edit())).status).toBe(200)
      }
    )
  })

  it.each(['media', 'incompatible'])(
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

  it('keeps a content-only save independent of an unavailable Media participant and source gate', async () => {
    const { invoke, edit, state } = fixture({}, true)
    vi.mocked(resolveEditMedia).mockRejectedValue(
      new Error('Media unavailable')
    )
    expect((await invoke(edit())).status).toBe(200)
    expect(state().history).toHaveLength(1)
    expect(resolveEditMedia).not.toHaveBeenCalled()
    expect(
      vi
        .mocked(postJson)
        .mock.calls.find(([url]) => url.endsWith('/prepare'))?.[1]
    ).toMatchObject({ media: false })
  })

  it.each(['open', 'closed'] as const)(
    'keeps typography redo available beside an unsupported video undo with the Media gate %s',
    async (gate) => {
      const { invoke, edit, state } = fixture({}, true)
      Object.assign(state().blocks.find((row) => row.id === 'sibling')!, {
        typename: 'VideoBlock',
        content: null,
        source: 'cloudflare',
        videoId: 'legacy-video'
      })
      const removed = await invoke(
        edit([{ type: 'block_remove', block: { id: 'sibling' } }])
      )
      expect(removed.status).toBe(200)
      const { data: removal } = await removed.json()
      const changed = await invoke(edit())
      expect(changed.status).toBe(200)
      const { data: typography } = await changed.json()
      expect(
        (
          await invoke({
            tool: 'journey_undo',
            input: {
              journeyId: 'journey',
              entryId: typography.historyId,
              expectedRevision: state().revision.toString(),
              idempotencyKey: randomUUID()
            }
          })
        ).status
      ).toBe(200)
      const authority = vi.mocked(postJson).getMockImplementation()!
      vi.mocked(postJson).mockImplementation(async (url, body, token) => {
        if (
          gate === 'closed' &&
          url.endsWith('/prepare') &&
          (body as { media?: boolean }).media
        )
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        return authority(url, body, token)
      })
      const fetch = vi.fn().mockRejectedValue(new Error('Media unavailable'))
      vi.stubGlobal('fetch', fetch)
      const before = structuredClone(state())
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }

      const response = await invoke(request)

      expect(response.status).toBe(200)
      const { data: description } = await response.json()
      expect(description).toMatchObject({
        undoEntryId: removal.historyId,
        redoEntryId: typography.historyId,
        entries: [
          { entryId: removal.historyId, state: 'undo', eligible: false },
          {
            entryId: typography.historyId,
            state: 'redo',
            eligible: true,
            requiredFeatures: []
          }
        ]
      })
      expect(
        (await invoke(request, {}, 'output', fingerprint(description))).status
      ).toBe(200)
      expect(fetch).not.toHaveBeenCalled()
      expect(state()).toEqual(before)
      vi.mocked(postJson).mockImplementation(authority)
      const redone = await invoke({
        tool: 'journey_redo',
        input: {
          journeyId: 'journey',
          entryId: typography.historyId,
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID()
        }
      })
      expect(redone.status).toBe(200)
      expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
        'Changed'
      )
    }
  )

  it.each([
    { stage: 'read', direction: 'undo' },
    { stage: 'read', direction: 'redo' },
    { stage: 'output', direction: 'undo' },
    { stage: 'output', direction: 'redo' }
  ] as const)(
    'allows a competing same-Journey write while $stage history $direction Media inspection is pending',
    async ({ stage, direction }) => {
      const { db, invoke, state, receipt } = await savedImageEdit(
        direction === 'undo' ? 'clear' : 'set'
      )
      if (direction === 'redo')
        expect(
          (
            await invoke({
              tool: 'journey_undo',
              input: {
                journeyId: 'journey',
                entryId: receipt.historyId,
                expectedRevision: state().revision.toString(),
                idempotencyKey: randomUUID()
              }
            })
          ).status
        ).toBe(200)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({ data: { requiresMediaLibrary: false } })
        )
      )
      const { data: description } = await (await invoke(request)).json()
      const transaction = db.$transaction.getMockImplementation()!
      let transactionFinished = Promise.resolve()
      db.$transaction.mockImplementation(async (...args) => {
        const previous = transactionFinished
        let release!: () => void
        transactionFinished = new Promise<void>((resolve) => {
          release = resolve
        })
        await previous
        try {
          return await transaction(...args)
        } finally {
          release()
        }
      })
      let inspectionStarted!: () => void
      const inspecting = new Promise<void>((resolve) => {
        inspectionStarted = resolve
      })
      let releaseInspection!: () => void
      const inspection = new Promise<void>((resolve) => {
        releaseInspection = resolve
      })
      vi.mocked(globalThis.fetch).mockImplementation(async () => {
        inspectionStarted()
        await inspection
        return Response.json({ data: { requiresMediaLibrary: false } })
      })
      const pending = invoke(request, {}, stage, fingerprint(description))
      await inspecting
      const save = db.$transaction((tx) =>
        tx.block.update({
          where: { id: 'text' },
          data: { content: 'Concurrent Admin save' }
        })
      )
      try {
        const saved = await Promise.race([
          save.then(() => true),
          new Promise<boolean>((resolve) =>
            setTimeout(() => resolve(false), 200)
          )
        ])
        expect(saved).toBe(true)
        expect(state().blocks.find(({ id }) => id === 'text')?.content).toBe(
          'Concurrent Admin save'
        )
      } finally {
        releaseInspection()
        await save
        const response = await pending
        expect(response.status).toBe(stage === 'read' ? 200 : 403)
        if (stage === 'read')
          expect((await response.json()).data.entries[0].eligible).toBe(false)
      }
    }
  )

  it.each(['selection', 'restored side', 'authorization'] as const)(
    'rejects stale history provenance when %s changes during inspection',
    async (change) => {
      const { invoke, state, journey } = await savedImageEdit('clear')
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      let inspectionStarted!: () => void
      const inspecting = new Promise<void>((resolve) => {
        inspectionStarted = resolve
      })
      let releaseInspection!: () => void
      const inspection = new Promise<void>((resolve) => {
        releaseInspection = resolve
      })
      const fetch = vi.fn(async () => {
        inspectionStarted()
        await inspection
        return Response.json({ data: { requiresMediaLibrary: false } })
      })
      vi.stubGlobal('fetch', fetch)
      const pending = invoke(request)
      await inspecting
      const entry = state().history[0]
      if (change === 'selection') entry.id = randomUUID()
      if (change === 'restored side')
        entry.changes = JSON.parse(
          JSON.stringify(entry.changes).replace('/asset/', '/replacement/')
        ) as Prisma.JsonValue
      if (change === 'authorization') journey.aiEditingEnabled = false
      releaseInspection()
      const response = await pending
      if (change === 'authorization') {
        expect(response.status).toBe(403)
      } else {
        expect(response.status).toBe(200)
        expect((await response.json()).data.entries[0].eligible).toBe(false)
      }
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['stalled', 'stalled body', 'slow passes'] as const)(
    'keeps typography redo available within one inspection budget with %s Media',
    async (latency) => {
      const { invoke, edit, state, receipt, journey } =
        await savedImageEdit('clear')
      const { data: typography } = await (await invoke(edit())).json()
      expect(
        (
          await invoke({
            tool: 'journey_undo',
            input: {
              journeyId: 'journey',
              entryId: typography.historyId,
              expectedRevision: state().revision.toString(),
              idempotencyKey: randomUUID()
            }
          })
        ).status
      ).toBe(200)
      vi.useFakeTimers()
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation((ms) => {
          const controller = new AbortController()
          setTimeout(
            () => controller.abort(new Error('Inspection timed out')),
            ms
          )
          return controller.signal
        })
      const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
        const signal = options!.signal!
        signal.throwIfAborted()
        if (latency === 'stalled body')
          return new Response(
            new ReadableStream({
              start(controller) {
                signal.addEventListener(
                  'abort',
                  () => controller.error(signal.reason),
                  { once: true }
                )
              }
            })
          )
        return new Promise<Response>((resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new Error('Inspection timed out')),
            { once: true }
          )
          if (latency === 'slow passes')
            setTimeout(
              () =>
                resolve(
                  Response.json({ data: { requiresMediaLibrary: true } })
                ),
              2000
            )
        })
      })
      vi.stubGlobal('fetch', fetch)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const before = structuredClone(state())
      const relay = async (
        stage: 'read' | 'output',
        dataHash?: string,
        status = 200
      ) => {
        let response: Response | undefined
        const pending = invoke(request, {}, stage, dataHash).then((value) => {
          response = value
          return value
        })
        await vi.advanceTimersByTimeAsync(3500)
        try {
          expect(response?.status).toBe(status)
          return response!
        } finally {
          await vi.runAllTimersAsync()
          await pending
        }
      }
      try {
        const { data: description } = await (await relay('read')).json()
        expect(description).toMatchObject({
          undoEntryId: receipt.historyId,
          redoEntryId: typography.historyId,
          entries: [
            {
              entryId: receipt.historyId,
              state: 'undo',
              eligible: latency === 'slow passes',
              ...(latency === 'slow passes'
                ? { requiredFeatures: ['mediaLibrary'] }
                : {})
            },
            {
              entryId: typography.historyId,
              state: 'redo',
              eligible: true,
              requiredFeatures: []
            }
          ]
        })
        await relay('output', fingerprint(description))
        expect(state()).toEqual(before)
        await relay(
          'output',
          fingerprint({ ...description, revision: '0' }),
          403
        )
        journey.aiEditingEnabled = false
        expect(
          (await invoke(request, {}, 'output', fingerprint(description))).status
        ).toBe(403)
      } finally {
        timeout.mockRestore()
        vi.useRealTimers()
      }
    }
  )

  it('withholds image undo beside typography redo after the initial Media gate denial', async () => {
    const { invoke, edit, state, receipt, journey } =
      await savedImageEdit('clear')
    const { data: typography } = await (await invoke(edit())).json()
    expect(
      (
        await invoke({
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            entryId: typography.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(200)
    const authority = vi.mocked(postJson).getMockImplementation()!
    vi.mocked(postJson).mockImplementation(async (url, body, token) => {
      if (url.endsWith('/prepare') && (body as { media?: boolean }).media)
        throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      return authority(url, body, token)
    })
    const fetch = vi.fn().mockRejectedValue(new Error('Media unavailable'))
    vi.stubGlobal('fetch', fetch)
    const before = structuredClone(state())
    const request: ReadRequest = {
      tool: 'journey_history',
      input: { journeyId: 'journey' }
    }
    expect((await invoke(request)).status).toBe(403)
    expect(postJson).toHaveBeenCalledWith(
      expect.stringContaining('/prepare'),
      expect.objectContaining({ stage: 'read', media: true }),
      expect.any(String)
    )
    vi.mocked(postJson).mockClear()
    const refreshed = await invoke(request, {}, 'read', undefined, '2', true)
    expect(refreshed.status).toBe(200)
    const { data: owner } = await refreshed.json()
    expect(owner).toMatchObject({
      undoEntryId: receipt.historyId,
      redoEntryId: typography.historyId,
      entries: [
        { entryId: receipt.historyId, eligible: false },
        { entryId: typography.historyId, eligible: true, requiredFeatures: [] }
      ]
    })
    expect(
      (await invoke(request, {}, 'output', fingerprint(owner), '2', true))
        .status
    ).toBe(200)
    for (const stage of ['read', 'output'])
      expect(postJson).toHaveBeenCalledWith(
        expect.stringContaining('/prepare'),
        expect.objectContaining({ stage, media: false }),
        expect.any(String)
      )
    expect(
      (await invoke(request, {}, 'output', fingerprint({}), '2', true)).status
    ).toBe(403)
    journey.aiEditingEnabled = false
    expect(
      (await invoke(request, {}, 'output', fingerprint(owner), '2', true))
        .status
    ).toBe(403)
    expect(fetch).not.toHaveBeenCalled()
    expect(state()).toEqual(before)
  })

  it('withholds Media restores on refresh after inspections succeed during read and stall only during output', async () => {
    const { invoke, edit, state, receipt, journey } =
      await savedImageEdit('clear')
    const { data: typography } = await (await invoke(edit())).json()
    expect(
      (
        await invoke({
          tool: 'journey_undo',
          input: {
            journeyId: 'journey',
            entryId: typography.historyId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
      ).status
    ).toBe(200)
    const request: ReadRequest = {
      tool: 'journey_history',
      input: { journeyId: 'journey' }
    }
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () =>
        Response.json({ data: { requiresMediaLibrary: true } })
      )
    vi.stubGlobal('fetch', fetch)
    const { data: original } = await (await invoke(request)).json()
    expect(original.entries).toMatchObject([
      { entryId: receipt.historyId, eligible: true },
      { entryId: typography.historyId, eligible: true }
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    const before = structuredClone(state())
    vi.useFakeTimers()
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => {
        const controller = new AbortController()
        setTimeout(() => controller.abort(new Error('Media stalled')), ms)
        return controller.signal
      })
    fetch.mockImplementation(
      async (_url, options) =>
        new Promise((_resolve, reject) => {
          options!.signal!.addEventListener(
            'abort',
            () => reject(new Error('Media stalled')),
            { once: true }
          )
        })
    )
    try {
      const stale = invoke(request, {}, 'output', fingerprint(original))
      await vi.advanceTimersByTimeAsync(3500)
      expect((await stale).status).toBe(403)
      vi.mocked(postJson).mockClear()
      const pendingRefresh = invoke(request, {}, 'read', undefined, '2', true)
      await vi.advanceTimersByTimeAsync(0)
      expect(fetch).toHaveBeenCalledTimes(2)
      const refreshed = await pendingRefresh
      expect(refreshed.status).toBe(200)
      const { data: freshOwner } = await refreshed.json()
      expect(freshOwner).toMatchObject({
        undoEntryId: receipt.historyId,
        redoEntryId: typography.historyId,
        entries: [
          { entryId: receipt.historyId, eligible: false },
          {
            entryId: typography.historyId,
            eligible: true,
            requiredFeatures: []
          }
        ]
      })
      expect(
        (
          await invoke(
            request,
            {},
            'output',
            fingerprint(freshOwner),
            '2',
            true
          )
        ).status
      ).toBe(200)
      expect(fetch).toHaveBeenCalledTimes(2)
      for (const stage of ['read', 'output'])
        expect(postJson).toHaveBeenCalledWith(
          expect.stringContaining('/prepare'),
          expect.objectContaining({ stage, media: false }),
          expect.any(String)
        )
      expect(state()).toEqual(before)
      expect(
        (await invoke(request, {}, 'output', fingerprint(original), '2', true))
          .status
      ).toBe(403)
      journey.aiEditingEnabled = false
      expect(
        (
          await invoke(
            request,
            {},
            'output',
            fingerprint(freshOwner),
            '2',
            true
          )
        ).status
      ).toBe(403)
    } finally {
      timeout.mockRestore()
      vi.useRealTimers()
    }
  })

  it.each([
    { scenario: 'empty', passes: 2 },
    { scenario: 'text-only', passes: 2 },
    { scenario: 'withheld-media', passes: 2 },
    { scenario: 'inspected-media', passes: 3 },
    { scenario: 'failed-inspection', passes: 3 }
  ] as const)(
    'uses $passes locked planning passes per stage for $scenario history',
    async ({ scenario, passes }) => {
      let countPlanning = false
      let preflightPasses = 0
      const hooks: JourneyEditHooks = {
        checkpoint: async (point) => {
          if (!countPlanning) return
          if (point === 'execution_prepared') {
            db.mcpEditHistory.findMany.mockClear()
            db.$queryRaw.mockClear()
          }
          if (point === 'before_accept')
            preflightPasses = db.mcpEditHistory.findMany.mock.calls.length
        }
      }
      const current =
        scenario === 'empty' || scenario === 'text-only'
          ? fixture(hooks, true)
          : await savedImageEdit('clear', hooks)
      const { db, invoke, edit, state } = current
      if (scenario === 'text-only')
        expect((await invoke(edit())).status).toBe(200)
      const fetch = vi
        .fn()
        .mockRejectedValue(new Error('Unexpected inspection'))
      if (scenario === 'inspected-media')
        fetch.mockImplementation(async () =>
          Response.json({ data: { requiresMediaLibrary: false } })
        )
      vi.stubGlobal('fetch', fetch)
      const before = structuredClone(state())
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      let dataHash: string | undefined
      countPlanning = true
      for (const stage of ['read', 'output'] as const) {
        const response = await invoke(
          request,
          {},
          stage,
          dataHash,
          '2',
          scenario === 'withheld-media'
        )
        expect(response.status).toBe(200)
        if (stage === 'read') {
          const { data } = await response.json()
          const description = historyResult.parse(data)
          expect(description.entries).toHaveLength(scenario === 'empty' ? 0 : 1)
          if (scenario !== 'empty')
            expect(description.entries[0].eligible).toBe(
              scenario === 'text-only' || scenario === 'inspected-media'
            )
          dataHash = fingerprint(data)
        }
        expect(preflightPasses).toBe(passes - 1)
        expect(db.mcpEditHistory.findMany).toHaveBeenCalledTimes(passes)
        for (const lock of ['"McpEditNamespace"', '"Journey"'])
          expect(
            db.$queryRaw.mock.calls.filter(([strings]) =>
              ('sql' in strings ? strings.sql : strings.join('')).includes(lock)
            )
          ).toHaveLength(passes)
      }
      expect(fetch).toHaveBeenCalledTimes(passes === 3 ? 2 : 0)
      expect(state()).toEqual(before)
    }
  )

  it('keeps typography history independent of a closed Media source gate through output release', async () => {
    const { invoke, edit } = fixture({}, true)
    expect((await invoke(edit())).status).toBe(200)
    const authority = vi.mocked(postJson).getMockImplementation()!
    vi.mocked(postJson).mockImplementation(async (url, body, token) => {
      if (url.endsWith('/prepare') && (body as { media?: boolean }).media)
        throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
      return authority(url, body, token)
    })
    const request: ReadRequest = {
      tool: 'journey_history',
      input: { journeyId: 'journey' }
    }

    const response = await invoke(request)

    expect(response.status).toBe(200)
    const { data: description } = await response.json()
    expect(description.entries[0]).toMatchObject({
      eligible: true,
      requiredFeatures: []
    })
    expect(
      (await invoke(request, {}, 'output', fingerprint(description))).status
    ).toBe(200)
  })

  it.each(['undo', 'redo'] as const)(
    'keeps an image-clear %s independent of a closed Media source gate through output release',
    async (direction) => {
      const { invoke, state, receipt } = await savedImageEdit(
        direction === 'undo' ? 'set' : 'clear'
      )
      if (direction === 'redo')
        expect(
          (
            await invoke({
              tool: 'journey_undo',
              input: {
                journeyId: 'journey',
                entryId: receipt.historyId,
                expectedRevision: state().revision.toString(),
                idempotencyKey: randomUUID()
              }
            })
          ).status
        ).toBe(200)
      const authority = vi.mocked(postJson).getMockImplementation()!
      vi.mocked(postJson).mockImplementation(async (url, body, token) => {
        if (url.endsWith('/prepare') && (body as { media?: boolean }).media)
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        return authority(url, body, token)
      })
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }

      const response = await invoke(request)

      expect(response.status).toBe(200)
      const { data: description } = await response.json()
      expect(description.entries).toEqual([
        expect.objectContaining({
          entryId: receipt.historyId,
          state: direction,
          eligible: true,
          requiredFeatures: []
        })
      ])
      expect(
        (await invoke(request, {}, 'output', fingerprint(description))).status
      ).toBe(200)
    }
  )

  it.each(
    (['read', 'output'] as const).flatMap((stage) =>
      (['unchanged', 'execution_prepared', 'after_accept'] as const).map(
        (checkpoint) => ({ stage, checkpoint })
      )
    )
  )(
    'rechecks the next history Media dependency under owning locks at $stage when $checkpoint',
    async ({ stage, checkpoint }) => {
      let changeHistory = false
      const { invoke, edit, state } = await savedImageEdit('clear', {
        checkpoint: async (point) => {
          if (!changeHistory || point !== checkpoint) return
          changeHistory = false
          state().history.pop()
        }
      })
      expect((await invoke(edit())).status).toBe(200)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const fetch = vi.fn().mockRejectedValue(new Error('Media unavailable'))
      vi.stubGlobal('fetch', fetch)
      const authority = vi.mocked(postJson).getMockImplementation()!
      vi.mocked(postJson).mockImplementation(async (url, body, token) => {
        if (url.endsWith('/prepare') && (body as { media?: boolean }).media)
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        return authority(url, body, token)
      })
      const initial = await invoke(request)
      expect(initial.status).toBe(200)
      const { data: description } = await initial.json()
      expect(description.entries[1]).toMatchObject({
        eligible: true,
        requiredFeatures: []
      })
      changeHistory = checkpoint !== 'unchanged'
      const response = await invoke(
        request,
        {},
        stage,
        fingerprint(description)
      )
      expect(response.status).toBe(checkpoint === 'unchanged' ? 200 : 403)
      expect(fetch).not.toHaveBeenCalled()
    }
  )

  it('returns the saved image-move receipt for output and exact retry while Media is unavailable', async () => {
    const { invoke, state, request, receipt } = await committedImageMove()
    const committed = structuredClone(state())
    vi.mocked(resolveEditMedia).mockRejectedValue(
      new Error('DEPENDENCY_UNAVAILABLE')
    )

    const output = await invoke(request, {}, 'output', fingerprint(receipt))
    expect(await output.json()).toEqual({ permitId: expect.any(String) })
    expect(output.status).toBe(200)
    const replay = await invoke(request)
    expect(replay.status).toBe(200)
    expect((await replay.json()).data).toEqual(receipt)
    expect(resolveEditMedia).toHaveBeenCalledOnce()
    expect(state()).toEqual(committed)
    expect(state().history).toHaveLength(1)
    expect(state().operations).toHaveLength(1)
  })

  it('preserves a media resolution failure when no competing save has retained a receipt', async () => {
    const { invoke, edit, state } = fixture({}, true)
    vi.mocked(resolveEditMedia).mockRejectedValue(
      new Error('DEPENDENCY_UNAVAILABLE')
    )
    const before = structuredClone(state())

    const response = await invoke(
      edit([
        {
          type: 'image_set',
          block: { id: 'image' },
          source: { source: 'history', blockId: 'source-image' }
        }
      ])
    )

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'DEPENDENCY_UNAVAILABLE' })
    expect(resolveEditMedia).toHaveBeenCalledOnce()
    expect(
      vi.mocked(postJson).mock.calls.some(([url]) => url.endsWith('/accept'))
    ).toBe(false)
    expect(state()).toEqual(before)
  })

  it.each(['media resolution', 'acceptance'] as const)(
    'rejects a fresh media edit when its revision changes during %s',
    async (boundary) => {
      let change: () => Promise<void> = async () => undefined
      const { db, invoke, edit, state } = fixture(
        {
          checkpoint: async (point) => {
            if (point === 'after_accept' && boundary === 'acceptance')
              await change()
          }
        },
        true
      )
      await db.block.create({
        data: {
          id: 'image',
          journeyId: 'journey',
          typename: 'ImageBlock',
          parentBlockId: 'card',
          parentOrder: 2
        }
      })
      change = async () => {
        await db.block.update({
          where: { id: 'text' },
          data: { content: 'Human' }
        })
      }
      vi.mocked(resolveEditMedia).mockImplementation(async () => {
        if (boundary === 'media resolution') await change()
        return {
          requiresMediaLibrary: false,
          website: false,
          sources: new Map()
        }
      })

      const response = await invoke(
        edit([{ type: 'image_set', block: { id: 'image' }, alt: 'New alt' }])
      )

      expect(response.status).toBe(200)
      expect((await response.json()).data).toMatchObject({
        kind: 'operation_failure',
        code: 'REVISION_CONFLICT'
      })
      expect(resolveEditMedia).toHaveBeenCalledOnce()
      expect(state().blocks.find(({ id }) => id === 'text')?.content).toBe(
        'Human'
      )
      expect(state().operations).toHaveLength(0)
      expect(state().history).toHaveLength(0)
      expect(state().events).toHaveLength(0)
    }
  )

  it('rejects changed media payloads and mismatched output without resolving the cleared source', async () => {
    const { invoke, state, request, receipt } = await committedImageMove()
    if (request.tool !== 'journey_edit') throw new Error('Expected an edit')
    const committed = structuredClone(state())
    const changed: ReadRequest = {
      ...request,
      input: {
        ...request.input,
        commands: [
          ...request.input.commands,
          { type: 'image_set', block: { id: 'source-image' }, alt: 'Changed' }
        ]
      }
    }

    expect((await (await invoke(changed)).json()).data).toEqual({
      contractVersion: '1',
      kind: 'operation_failure',
      code: 'IDEMPOTENCY_KEY_REUSED'
    })
    expect(
      (await invoke(changed, {}, 'output', fingerprint(receipt))).status
    ).toBe(403)
    expect((await invoke(request, {}, 'output', 'b'.repeat(64))).status).toBe(
      403
    )
    expect(resolveEditMedia).toHaveBeenCalledOnce()
    expect(state()).toEqual(committed)
  })

  it.each(['expired', 'missing'] as const)(
    'reports an %s stored media result without resolving the cleared source',
    async (condition) => {
      const { invoke, state, request, receipt } = await committedImageMove()
      if (condition === 'expired')
        state().operations[0].resultExpiresAt = new Date(0)
      else state().operations[0].result = null
      const committed = structuredClone(state())

      expect((await (await invoke(request)).json()).data).toEqual({
        contractVersion: '1',
        kind: 'operation_failure',
        code: 'RESULT_EXPIRED'
      })
      expect(
        (await invoke(request, {}, 'output', fingerprint(receipt))).status
      ).toBe(403)
      expect(resolveEditMedia).toHaveBeenCalledOnce()
      expect(state()).toEqual(committed)
    }
  )

  it.each([
    'access',
    'authority',
    'actor',
    'client',
    'retired',
    'journey'
  ] as const)(
    'refuses media receipt recovery and output after losing %s authorization or ownership',
    async (condition) => {
      const { db, journey, invoke, state, request, receipt } =
        await committedImageMove()
      if (condition === 'access') journey.team.userTeams = []
      if (condition === 'authority')
        vi.mocked(postJson).mockRejectedValue(
          new Error('ACCESS_DENIED_OR_NOT_FOUND')
        )
      if (condition === 'journey') state().operations[0].journeyId = 'foreign'
      if (['actor', 'client', 'retired'].includes(condition))
        db.mcpEditNamespace.findUniqueOrThrow.mockResolvedValue({
          id: 'connection',
          actorId: condition === 'actor' ? 'other' : 'alice',
          clientId: condition === 'client' ? 'other' : 'client',
          retiredAt: condition === 'retired' ? new Date() : null
        } as never)
      const committed = structuredClone(state())

      const replay = await invoke(request)
      if (condition === 'journey')
        expect((await replay.json()).data.code).toBe('RESULT_UNAVAILABLE')
      else {
        expect(replay.status).toBe(403)
        expect(await replay.json()).toEqual({
          error: 'ACCESS_DENIED_OR_NOT_FOUND'
        })
      }
      expect(
        (await invoke(request, {}, 'output', fingerprint(receipt))).status
      ).toBe(403)
      expect(resolveEditMedia).toHaveBeenCalledOnce()
      expect(state()).toEqual(committed)
    }
  )

  it.each([
    'resolution',
    'resolution rejection',
    'dependency loss',
    'acceptance'
  ] as const)(
    'returns a concurrent media save when its key appears during %s',
    async (boundary) => {
      featureAuthority()
      let compete = () => Promise.resolve()
      const { db, invoke, edit, state } = fixture(
        {
          checkpoint: async (point) => {
            if (point === 'after_accept' && boundary === 'acceptance')
              await compete()
          }
        },
        true
      )
      await db.block.create({
        data: {
          id: 'source-image',
          journeyId: 'journey',
          typename: 'ImageBlock',
          parentBlockId: 'card',
          parentOrder: 2,
          src: 'https://imagedelivery.net/account/ready/public'
        }
      })
      const source = { source: 'history' as const, blockId: 'source-image' }
      const request = edit([
        {
          type: 'block_add',
          card: { id: 'card' },
          key: 'destination',
          content: { kind: 'image' },
          placement: { position: 'end' }
        },
        { type: 'image_set', block: { local: 'destination' }, source },
        { type: 'image_source_clear', block: { id: source.blockId } }
      ])
      let competing = false
      let concurrentReceipt: unknown
      compete = async () => {
        if (competing) return
        competing = true
        const response = await invoke(request)
        expect(response.status).toBe(200)
        concurrentReceipt = (await response.json()).data
      }
      vi.mocked(resolveEditMedia).mockImplementation(async () => {
        const initialResolution = !competing
        if (boundary !== 'acceptance') await compete()
        if (boundary === 'resolution rejection' && initialResolution)
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        if (boundary === 'dependency loss' && initialResolution)
          throw new Error('DEPENDENCY_UNAVAILABLE')
        return {
          requiresMediaLibrary: true,
          website: false,
          sources: new Map([
            [
              mediaSourceKey(source),
              {
                kind: 'image',
                src: 'https://imagedelivery.net/account/ready/public',
                width: 800,
                height: 600,
                blurhash: 'trusted'
              }
            ]
          ])
        }
      })

      const response = await invoke(request)
      expect(response.status).toBe(200)
      expect((await response.json()).data).toEqual(concurrentReceipt)
      expect(state().operations).toHaveLength(1)
      expect(state().history).toHaveLength(1)
      expect(
        state().blocks.filter(({ typename }) => typename === 'ImageBlock')
      ).toHaveLength(2)
      expect(
        state().blocks.find(({ id }) => id === source.blockId)?.src
      ).toBeNull()
    }
  )

  it.each(['undo', 'redo'] as const)(
    'reports the Media requirement for the restored side of an image %s and preserves output authorization',
    async (direction) => {
      const authority = featureAuthority()
      let disableAtCommit = false
      const { db, invoke, edit, state, journey } = fixture(
        {
          checkpoint: async (point) => {
            if (point === 'after_accept' && disableAtCommit)
              authority.disabled.add('mediaLibrary')
          }
        },
        true
      )
      const src = 'https://imagedelivery.net/account/asset/public'
      await db.block.create({
        data: {
          id: 'image',
          journeyId: 'journey',
          typename: 'ImageBlock',
          parentBlockId: 'card',
          parentOrder: 2,
          src: direction === 'undo' ? src : null,
          width: 800,
          height: 600,
          blurhash: 'trusted'
        }
      })
      vi.mocked(resolveEditMedia).mockResolvedValue({
        requiresMediaLibrary: false,
        website: false,
        sources: new Map([
          [
            mediaSourceKey({ source: 'library', id: 'asset' }),
            { kind: 'image', src, width: 800, height: 600, blurhash: 'trusted' }
          ]
        ])
      })
      const source = { source: 'library' as const, id: 'asset' }
      const response = await invoke(
        edit([
          direction === 'undo'
            ? { type: 'image_source_clear', block: { id: 'image' } }
            : { type: 'image_set', block: { id: 'image' }, source }
        ])
      )
      expect(response.status).toBe(200)
      const { data: receipt } = await response.json()
      if (direction === 'redo')
        expect(
          (
            await invoke({
              tool: 'journey_undo',
              input: {
                journeyId: 'journey',
                entryId: receipt.historyId,
                expectedRevision: state().revision.toString(),
                idempotencyKey: randomUUID()
              }
            })
          ).status
        ).toBe(200)
      const request: ReadRequest = {
        tool: 'journey_history',
        input: { journeyId: 'journey' }
      }
      const fetch = vi.mocked(globalThis.fetch)
      const decide = fetch.getMockImplementation()!
      let requiresMediaLibrary = true
      fetch.mockImplementation(async (url, options) => {
        if (url === config.authoringUrl) return decide(url, options)
        if (typeof options?.body !== 'string')
          throw new Error('Expected a serialized Media inspection')
        const body = JSON.parse(options.body)
        expect(body).toMatchObject({
          request,
          history: { entryId: receipt.historyId, direction },
          sources: [{ source: 'history', blockId: 'image' }]
        })
        expect(body.mediaLibraryAllowed).toBeUndefined()
        return Response.json({ data: { requiresMediaLibrary } })
      })
      const before = structuredClone(state())
      const { data: description } = await (await invoke(request)).json()
      expect(description.entries[0]).toMatchObject({
        eligible: true,
        requiredFeatures: ['mediaLibrary']
      })
      expect(
        (await invoke(request, {}, 'output', fingerprint(description))).status
      ).toBe(200)
      expect(
        vi
          .mocked(postJson)
          .mock.calls.filter(([url]) => url.endsWith('/prepare'))
          .at(-1)?.[1]
      ).toMatchObject({ media: true })
      const prepare = vi.mocked(postJson).getMockImplementation()!
      vi.mocked(postJson).mockImplementation(async (url, body, token) => {
        if (url.endsWith('/prepare') && (body as { media?: boolean }).media)
          throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
        return prepare(url, body, token)
      })
      expect((await invoke(request)).status).toBe(403)
      expect(
        (await invoke(request, {}, 'output', fingerprint(description))).status
      ).toBe(403)
      vi.mocked(postJson).mockImplementation(prepare)
      authority.disabled.add('mediaLibrary')
      expect((await (await invoke(request)).json()).data).toEqual(description)
      requiresMediaLibrary = false
      const { data: exempt } = await (await invoke(request)).json()
      expect(exempt.entries[0]).toMatchObject({
        eligible: true,
        requiredFeatures: []
      })
      expect(
        (await invoke(request, {}, 'output', fingerprint(description))).status
      ).toBe(403)
      expect(state()).toEqual(before)
      journey.aiEditingEnabled = false
      expect(
        (await invoke(request, {}, 'output', fingerprint(exempt))).status
      ).toBe(403)
      journey.aiEditingEnabled = true
      const restore = (): ReadRequest => ({
        tool: direction === 'undo' ? 'journey_undo' : 'journey_redo',
        input: {
          journeyId: 'journey',
          entryId: receipt.historyId,
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID()
        }
      })
      vi.mocked(resolveEditMedia).mockResolvedValue({
        requiresMediaLibrary: true,
        website: false,
        sources: new Map([
          [
            'image',
            { kind: 'image', src, width: 800, height: 600, blurhash: 'trusted' }
          ]
        ])
      })
      expect((await invoke(restore())).status).toBe(403)
      expect(state()).toEqual(before)
      authority.disabled.clear()
      disableAtCommit = true
      expect((await invoke(restore())).status).toBe(403)
      expect(state()).toEqual(before)
      authority.disabled.clear()
      disableAtCommit = false
      expect((await invoke(restore())).status).toBe(200)
      const mediaCalls = () =>
        fetch.mock.calls.filter(
          ([url]) => url === 'https://media.example/mcp/media-sources'
        ).length
      const callsBeforeClear = mediaCalls()
      const { data: clear } = await (await invoke(request)).json()
      expect(clear.entries[0]).toMatchObject({
        eligible: true,
        requiredFeatures: []
      })
      expect(mediaCalls()).toBe(callsBeforeClear)
    }
  )

  it.each(['draft', 'published'])(
    'attaches a ready image and background under dynamic %s authority and saves exact undo/redo with public delivery',
    async (status) => {
      const { invoke, edit, state, journey } = fixture({}, true)
      journey.status = status
      const source = { source: 'library' as const, id: 'ready-image' }
      vi.mocked(resolveEditMedia).mockResolvedValue({
        requiresMediaLibrary: false,
        website: false,
        sources: new Map([
          [
            mediaSourceKey(source),
            {
              kind: 'image',
              src: 'https://imagedelivery.net/account/ready/public',
              width: 800,
              height: 600,
              blurhash: 'trusted'
            }
          ]
        ])
      })
      const response = await invoke(
        edit([
          {
            type: 'block_add',
            card: { id: 'card' },
            key: 'image',
            content: { kind: 'image' },
            placement: { position: 'end' }
          },
          {
            type: 'image_set',
            block: { local: 'image' },
            source,
            alt: 'Human alt',
            focalLeft: 25
          },
          {
            type: 'media_slot_set',
            target: { owner: { id: 'card' }, slot: 'cover' },
            media: { kind: 'image', source }
          }
        ])
      )
      expect(response.status).toBe(200)
      const entryId = state().history[0].id
      const image = state().blocks.find((block) => block.alt === 'Human alt')!
      expect(image).toMatchObject({
        src: 'https://imagedelivery.net/account/ready/public',
        focalLeft: 25,
        width: 800
      })
      expect(state().history).toHaveLength(1)
      for (const tool of ['journey_undo', 'journey_redo'] as const) {
        const result = await invoke({
          tool,
          input: {
            journeyId: 'journey',
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID(),
            entryId
          }
        })
        expect(result.status).toBe(200)
      }
      expect(state().history).toHaveLength(1)
      expect(
        state().effects.filter(
          (effect) => effect.kind === 'public_revalidation'
        )
      ).toHaveLength(status === 'published' ? 3 : 0)
      expect(journey.status).toBe(status)
      expect(
        vi
          .mocked(postJson)
          .mock.calls.filter(([url]) => url.endsWith('/prepare'))
          .every(([, body]) => (body as { media: boolean }).media)
      ).toBe(true)
    }
  )

  it.each([
    { revokeAt: 'source resolution', phases: ['planning', 'planning'] },
    { revokeAt: 'commit', phases: ['planning', 'planning', 'commit'] }
  ])(
    'denies an attachment when MCP library access is revoked at $revokeAt',
    async ({ revokeAt, phases }) => {
      const authority = featureAuthority()
      const { invoke, edit, state } = fixture(
        {
          checkpoint: async (point) => {
            if (point === 'after_accept' && revokeAt === 'commit')
              authority.disabled.add('mediaLibrary')
          }
        },
        true
      )
      const source = { source: 'library' as const, id: 'ready-image' }
      const realMedia =
        await vi.importActual<typeof import('./mcpMediaClient')>(
          './mcpMediaClient'
        )
      vi.mocked(resolveEditMedia).mockImplementationOnce(
        realMedia.resolveEditMedia
      )

      const fetch = vi.mocked(globalThis.fetch)
      const decide = fetch.getMockImplementation()!
      fetch.mockImplementation(async (url, options) => {
        if (url === config.authoringUrl) return decide(url, options)
        if (typeof options?.body !== 'string')
          throw new Error('Expected a serialized Media request')
        expect(JSON.parse(options.body)).toMatchObject({
          mediaLibraryAllowed: true
        })
        expect(authority.requests.map(({ phase }) => phase)).toEqual([
          'planning'
        ])
        if (revokeAt === 'source resolution')
          authority.disabled.add('mediaLibrary')
        return Response.json({
          data: {
            requiresMediaLibrary: true,
            sources: {
              [mediaSourceKey(source)]: {
                kind: 'image',
                src: 'https://imagedelivery.net/account/ready/public',
                width: 800,
                height: 600,
                blurhash: 'trusted'
              }
            }
          }
        })
      })

      const response = await invoke(
        edit([
          {
            type: 'media_slot_set',
            target: { owner: { id: 'card' }, slot: 'cover' },
            media: { kind: 'image', source }
          }
        ])
      )
      expect(response.status).toBe(403)
      expect(state().revision).toBe(1n)
      expect(state().history).toHaveLength(0)
      expect(
        state().blocks.find(({ id }) => id === 'card')?.coverBlockId
      ).toBeNull()
      expect(
        authority.requests.map(({ phase, features }) => ({ phase, features }))
      ).toEqual(phases.map((phase) => ({ phase, features: ['mediaLibrary'] })))
    }
  )

  it('requires the current website rollout for media changes to an existing logo and its undo', async () => {
    const { db, invoke, edit, state, journey } = fixture({}, true)
    journey.website = true
    journey.logoImageBlockId = 'logo'
    state().blocks.push({
      ...emptyBlock('journey', 'ImageBlock', 'logo'),
      parentOrder: null,
      src: 'https://imagedelivery.net/account/old/public',
      action: null
    } as unknown as Block)
    db.journey.findFirst.mockResolvedValue(journey as never)
    const source = { source: 'library' as const, id: 'ready-image' }
    const ready = {
      kind: 'image' as const,
      src: 'https://imagedelivery.net/account/ready/public',
      width: 800,
      height: 600,
      blurhash: 'trusted'
    }
    vi.mocked(resolveEditMedia).mockResolvedValue({
      requiresMediaLibrary: false,
      website: true,
      sources: new Map([[mediaSourceKey(source), ready]])
    })
    const authority = featureAuthority()
    authority.disabled.add('websiteMode')
    expect(
      (
        await invoke(
          edit([{ type: 'image_set', block: { id: 'logo' }, source }])
        )
      ).status
    ).toBe(403)
    expect(state().history).toHaveLength(0)
    authority.disabled.clear()
    expect(
      (
        await invoke(
          edit([{ type: 'image_set', block: { id: 'logo' }, source }])
        )
      ).status
    ).toBe(200)
    expect(
      authority.requests.some((plan) => plan.features.includes('websiteMode'))
    ).toBe(true)
    authority.disabled.add('websiteMode')
    const undo = await invoke({
      tool: 'journey_undo',
      input: {
        journeyId: 'journey',
        expectedRevision: state().revision.toString(),
        idempotencyKey: randomUUID(),
        entryId: state().history[0].id
      }
    })
    expect(undo.status).toBe(403)
    expect(state().history[0].undone).toBe(false)
  })

  it.each(
    [true, false].flatMap((website) =>
      [true, false].flatMap((appearanceFirst) =>
        (
          [
            'default',
            'source fill',
            'settings fill',
            'source fit',
            'settings fit',
            'source and settings fit',
            'two settings fit'
          ] as const
        ).map((playback) => ({ website, appearanceFirst, playback }))
      )
    )
  )(
    'plans and commits Mux $playback for final website $website, appearance first: $appearanceFirst',
    async ({ website, appearanceFirst, playback }) => {
      const authority = featureAuthority()
      let accepted = false
      const { invoke, edit, state, journey } = fixture(
        {
          checkpoint: async (point) => {
            if (point === 'after_accept') accepted = true
          }
        },
        true
      )
      journey.website = !website
      state().blocks.splice(2)
      const source = { source: 'mux', videoId: 'ready-video' } as const
      vi.mocked(resolveEditMedia).mockResolvedValue({
        requiresMediaLibrary: false,
        website: journey.website,
        languageId: journey.languageId,
        sources: new Map([
          [
            mediaSourceKey(source),
            {
              kind: 'video',
              source: 'mux',
              videoId: source.videoId,
              videoVariantLanguageId: null,
              title: 'Controlled video',
              description: null,
              image: null,
              duration: 60,
              subtitleLanguageIds: [],
              subtitleStatus: 'ready'
            }
          ]
        ])
      })
      const appearance: EditInput['commands'][number] = {
        type: 'journey_appearance_set',
        website
      }
      const video: EditInput['commands'] = [
        {
          type: 'block_add',
          key: 'video',
          card: { id: 'card' },
          content: { kind: 'video' },
          placement: { position: 'end' }
        },
        {
          type: 'video_source_set',
          block: { local: 'video' },
          source,
          ...(playback === 'source fill'
            ? { settings: { objectFit: 'fill' as const } }
            : playback === 'source fit' ||
                playback === 'source and settings fit'
              ? { settings: { objectFit: 'fit' as const } }
              : {})
        }
      ]
      if (
        playback === 'settings fill' ||
        playback === 'settings fit' ||
        playback === 'source and settings fit' ||
        playback === 'two settings fit'
      )
        video.push({
          type: 'video_settings_set',
          block: { local: 'video' },
          objectFit: playback === 'settings fill' ? 'fill' : 'fit'
        })
      if (playback === 'two settings fit')
        video.push({
          type: 'video_settings_set',
          block: { local: 'video' },
          objectFit: 'fit'
        })
      const before = structuredClone(state())
      const response = await invoke(
        edit(appearanceFirst ? [appearance, ...video] : [...video, appearance])
      )
      const result = await response.json()
      if (
        (website && playback.endsWith('fill')) ||
        playback === 'source and settings fit' ||
        playback === 'two settings fit'
      ) {
        expect(response.status).toBe(403)
        expect(result).toEqual({ error: 'VALIDATION_FAILED' })
        expect(accepted).toBe(false)
        expect(journey.website).toBe(!website)
        expect(state()).toEqual(before)
        return
      }
      expect(response.status, JSON.stringify(result)).toBe(200)
      expect(accepted).toBe(true)
      expect(journey.website).toBe(website)
      expect(
        state().blocks.find(({ id }) => id === result.data.idMap.video)
      ).toMatchObject({
        source: 'mux',
        videoId: source.videoId,
        objectFit: playback.endsWith('fill')
          ? 'fill'
          : playback !== 'default' || website
            ? 'fit'
            : null,
        startAt: 0,
        endAt: 60,
        autoplay: true,
        muted: false,
        showGeneratedSubtitles: false,
        subtitleLanguageId: null
      })
      expect(state().revision).toBe(3n)
      expect(state().history).toHaveLength(1)
      expect(authority.requests.map(({ phase }) => phase)).toEqual([
        'planning',
        'commit'
      ])
    }
  )

  it('restores null Website Mode and foreground Mux fill exactly through undo and redo', async () => {
    featureAuthority()
    const { invoke, edit, state, journey } = fixture({}, true)
    journey.website = null
    const source = { source: 'mux', videoId: 'ready-video' } as const
    state().blocks.splice(2, 2, {
      ...emptyBlock('journey', 'VideoBlock', 'video'),
      parentBlockId: 'card',
      parentOrder: 0,
      source: 'mux',
      videoId: source.videoId,
      duration: 60,
      startAt: 0,
      endAt: 60,
      objectFit: 'fill',
      autoplay: false,
      muted: false,
      showGeneratedSubtitles: false,
      action: null
    } as unknown as Block)
    vi.mocked(resolveEditMedia).mockImplementation(async () => ({
      requiresMediaLibrary: false,
      website: journey.website,
      languageId: journey.languageId,
      sources: new Map([
        [
          mediaSourceKey(source),
          {
            kind: 'video' as const,
            source: 'mux' as const,
            videoId: source.videoId,
            videoVariantLanguageId: null,
            title: null,
            description: null,
            image: null,
            duration: 60,
            subtitleLanguageIds: [],
            subtitleStatus: 'ready' as const
          }
        ]
      ])
    }))
    const before = structuredClone(state().blocks)
    const saved = await invoke(
      edit([
        { type: 'journey_appearance_set', website: true },
        {
          type: 'video_settings_set',
          block: { id: 'video' },
          objectFit: 'fit'
        }
      ])
    )
    expect(saved.status).toBe(200)
    expect(journey.website).toBe(true)
    expect(state().blocks.find(({ id }) => id === 'video')?.objectFit).toBe(
      'fit'
    )
    const after = structuredClone(state().blocks)
    const entryId = state().history[0].id
    for (const tool of ['journey_undo', 'journey_redo'] as const) {
      const response = await invoke({
        tool,
        input: {
          journeyId: 'journey',
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID(),
          entryId
        }
      })
      expect(response.status, JSON.stringify(await response.json())).toBe(200)
      expect(journey.website).toBe(tool === 'journey_undo' ? null : true)
      expect(state().blocks).toEqual(tool === 'journey_undo' ? before : after)
      expect(state().history[0].undone).toBe(tool === 'journey_undo')
    }
    expect(state().history).toHaveLength(1)
  })

  it('saves planned website logos, removal and exact undo/redo with current rollout approval', async () => {
    const authority = featureAuthority()
    const { invoke, edit, state, journey } = fixture({}, true)
    const source = { source: 'library' as const, id: 'ready-logo' }
    vi.mocked(resolveEditMedia).mockImplementation(async () => ({
      requiresMediaLibrary: false,
      website: journey.website,
      languageId: journey.languageId,
      sources: new Map([
        [
          mediaSourceKey(source),
          {
            kind: 'image' as const,
            src: 'https://imagedelivery.net/account/logo/public',
            width: 800,
            height: 600,
            blurhash: 'trusted'
          }
        ]
      ])
    }))
    const saved = await invoke(
      edit([
        { type: 'journey_appearance_set', website: true },
        {
          type: 'media_slot_set',
          target: { slot: 'logo' },
          media: { kind: 'image', source }
        }
      ])
    )
    expect(saved.status).toBe(200)
    const logoId = journey.logoImageBlockId
    expect(logoId).toEqual(expect.any(String))
    expect(journey.website).toBe(true)
    expect(state().history).toHaveLength(1)
    for (const tool of ['journey_undo', 'journey_redo'] as const) {
      const response = await invoke({
        tool,
        input: {
          journeyId: 'journey',
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID(),
          entryId: state().history[0].id
        }
      })
      expect(response.status).toBe(200)
      expect(journey.website).toBe(tool === 'journey_redo')
      expect(journey.logoImageBlockId).toBe(
        tool === 'journey_redo' ? logoId : null
      )
      expect(
        state().blocks.find(({ id }) => id === logoId)?.deletedAt === null
      ).toBe(tool === 'journey_redo')
    }
    const removal: EditInput['commands'] = [
      { type: 'media_slot_clear', target: { slot: 'logo' } },
      { type: 'journey_appearance_set', website: false }
    ]
    authority.disabled.add('websiteMode')
    expect((await invoke(edit(removal))).status).toBe(403)
    expect(journey.logoImageBlockId).toBe(logoId)
    authority.disabled.clear()
    expect((await invoke(edit(removal))).status).toBe(200)
    expect(journey).toMatchObject({ website: false, logoImageBlockId: null })
    const undo = await invoke({
      tool: 'journey_undo',
      input: {
        journeyId: 'journey',
        expectedRevision: state().revision.toString(),
        idempotencyKey: randomUUID(),
        entryId: state().history.at(-1)!.id
      }
    })
    expect(undo.status).toBe(200)
    expect(journey).toMatchObject({ website: true, logoImageBlockId: logoId })
    expect(
      authority.requests.every(({ features }) =>
        features.includes('websiteMode')
      )
    ).toBe(true)
  })

  describe('language and caption batches', () => {
    const source = { source: 'mux', videoId: 'captioned-video' } as const
    function captionFixture(hooks: JourneyEditHooks = {}) {
      const current = fixture(hooks, true)
      vi.mocked(resolveEditMedia).mockImplementation(async () => ({
        requiresMediaLibrary: false,
        website: current.journey.website,
        languageId: current.journey.languageId,
        sources: new Map([
          [
            mediaSourceKey(source),
            {
              kind: 'video' as const,
              source: 'mux' as const,
              videoId: source.videoId,
              videoVariantLanguageId: null,
              title: 'Controlled captioned video',
              description: null,
              image: null,
              duration: 60,
              subtitleLanguageIds: ['529', '21046'],
              subtitleStatus: 'ready' as const
            }
          ]
        ])
      }))
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(async (_url, options) => {
          if (typeof options?.body !== 'string')
            throw new Error('Expected a serialized language request')
          const { variables } = JSON.parse(options.body) as {
            variables: { id: string }
          }
          return Response.json({ data: { language: { id: variables.id } } })
        })
      )
      return current
    }
    function captionCommands(
      subtitleLanguageId = '21046',
      languageFirst = true
    ): EditInput['commands'] {
      const language: EditInput['commands'][number] = {
        type: 'journey_details_set',
        languageId: '21046'
      }
      const video: EditInput['commands'] = [
        {
          type: 'step_add',
          key: 'video_step',
          cardKey: 'video_card',
          content: [{ key: 'video', content: { kind: 'video' } }],
          placement: { position: 'end' }
        },
        {
          type: 'video_source_set',
          block: { local: 'video' },
          source,
          settings: { showGeneratedSubtitles: true, subtitleLanguageId }
        }
      ]
      return languageFirst ? [language, ...video] : [...video, language]
    }

    it.each([true, false])(
      'saves matching captions through the planner and undo/redo, language first: %s',
      async (languageFirst) => {
        const { invoke, edit, state, journey } = captionFixture()
        const saved = await invoke(
          edit(captionCommands('21046', languageFirst))
        )
        expect(saved.status).toBe(200)
        expect(journey.languageId).toBe('21046')
        const video = state().blocks.find(
          ({ typename }) => typename === 'VideoBlock'
        )!
        expect(video).toMatchObject({
          subtitleLanguageId: '21046',
          showGeneratedSubtitles: true,
          deletedAt: null
        })
        for (const tool of ['journey_undo', 'journey_redo'] as const) {
          const response = await invoke({
            tool,
            input: {
              journeyId: 'journey',
              expectedRevision: state().revision.toString(),
              idempotencyKey: randomUUID(),
              entryId: state().history[0].id
            }
          })
          expect(response.status).toBe(200)
          expect(journey.languageId).toBe(
            tool === 'journey_redo' ? '21046' : '529'
          )
          expect(
            state().blocks.find(({ id }) => id === video.id)?.deletedAt === null
          ).toBe(tool === 'journey_redo')
        }
        expect(state().history).toHaveLength(1)
      }
    )

    it.each([true, false])(
      'rejects a final-language mismatch atomically, language first: %s',
      async (languageFirst) => {
        const { invoke, edit, state, journey } = captionFixture()
        const before = structuredClone(state())
        const response = await invoke(
          edit(captionCommands('529', languageFirst))
        )
        expect(response.status).toBe(403)
        expect(journey.languageId).toBe('529')
        expect(state()).toEqual(before)
      }
    )

    it.each(
      [true, false].flatMap((languageFirst) =>
        (['after_content', 'after_history'] as const).map((checkpoint) => ({
          languageFirst,
          checkpoint
        }))
      )
    )(
      'rolls back language, media and history at $checkpoint, language first: $languageFirst',
      async ({ languageFirst, checkpoint }) => {
        let checkpointState:
          | { languageId: string; blocks: Block[]; history: History[] }
          | undefined
        const { invoke, edit, state, journey } = captionFixture({
          checkpoint: async (point) => {
            if (point !== checkpoint) return
            checkpointState = structuredClone({
              languageId: journey.languageId,
              blocks: state().blocks,
              history: state().history
            })
            throw new Error('Controlled rollback')
          }
        })
        const before = structuredClone(state())
        expect(
          (await invoke(edit(captionCommands('21046', languageFirst)))).status
        ).not.toBe(200)
        expect(checkpointState?.languageId).toBe('21046')
        expect(checkpointState?.blocks).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              typename: 'VideoBlock',
              subtitleLanguageId: '21046',
              showGeneratedSubtitles: true
            })
          ])
        )
        expect(checkpointState?.history).toHaveLength(
          checkpoint === 'after_history' ? 1 : 0
        )
        expect(journey.languageId).toBe('529')
        expect(state()).toEqual(before)
      }
    )
  })

  it('saves one batch, recovers its exact receipt and restores the same values through undo and redo', async () => {
    const { invoke, edit, state } = fixture()
    const request = edit()
    const response = await invoke(request)
    expect(response.status).toBe(200)
    const { data: receipt } = await response.json()
    expect(receipt).toMatchObject({
      kind: 'historical_receipt',
      committedRevision: '2',
      adminLink: 'https://admin.example/journeys/journey'
    })
    expect(receipt).not.toHaveProperty('previewLink')
    expect(JSON.stringify(receipt)).not.toContain('/preview')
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
    expect(state().notice).toMatchObject({
      lastMcpRevision: 3n,
      lastMcpFocusStepId: 'step'
    })
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Original'
    )
    expect((await invoke(action('journey_redo'))).status).toBe(200)
    expect(state().notice).toMatchObject({
      lastMcpRevision: 4n,
      lastMcpFocusStepId: 'step'
    })
    expect(state().blocks.find((row) => row.id === 'text')?.content).toBe(
      'Changed'
    )
    expect(state().history).toHaveLength(1)
    expect(state().operations).toHaveLength(3)
    expect(state().events.map(({ kind }) => kind)).toEqual([
      'edit',
      'undo',
      'redo'
    ])
  })

  it('saves a live published edit and its history with a durable public delivery intent', async () => {
    const { db, journey, invoke, edit, state } = fixture()
    journey.status = 'published'
    const publishedAt = journey.publishedAt
    const request = edit()
    const response = await invoke(request)
    expect(response.status).toBe(200)
    const { data: receipt } = await response.json()
    expect(receipt).toMatchObject({
      status: 'committed',
      committedRevision: '2',
      publicDelivery: { state: 'pending', observedAt: 'commit' }
    })
    expect(db.mcpEditEffect.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'public_revalidation',
          status: 'pending',
          completedAt: null,
          payload: expect.objectContaining({
            revision: '2',
            paths: expect.arrayContaining([
              '/home/saved-journey',
              '/home/embed/saved-journey'
            ])
          })
        })
      })
    )
    expect((await (await invoke(request)).json()).data).toEqual(receipt)
    for (const tool of ['journey_undo', 'journey_redo'] as const) {
      const result = await invoke({
        tool,
        input: {
          journeyId: journey.id,
          entryId: receipt.historyId,
          expectedRevision: state().revision.toString(),
          idempotencyKey: randomUUID()
        }
      })
      expect(result.status).toBe(200)
      expect((await result.json()).data.publicDelivery.state).toBe('pending')
    }
    expect(state().operations).toHaveLength(3)
    expect(state().history).toHaveLength(1)
    expect(state().events.map(({ kind }) => kind)).toEqual([
      'edit',
      'undo',
      'redo'
    ])
    expect(
      state().effects.filter((effect) => effect.kind === 'public_revalidation')
    ).toHaveLength(3)
    expect(journey.status).toBe('published')
    expect(journey.publishedAt).toBe(publishedAt)
  })

  it('retains both old and new website Step routes in the same saved intent', async () => {
    featureAuthority()
    const { journey, invoke, edit, state } = fixture()
    journey.status = 'published'
    journey.website = true
    state().blocks.find((block) => block.id === 'step')!.slug = 'before'
    const response = await invoke(
      edit([{ type: 'card_slug_set', step: { id: 'step' }, slug: 'after' }])
    )
    expect(response.status).toBe(200)
    const intent = state().effects.find(
      (effect) => effect.kind === 'public_revalidation'
    )!
    expect(intent.payload).toMatchObject({
      paths: expect.arrayContaining([
        '/home/saved-journey/before',
        '/home/saved-journey/after',
        '/home/saved-journey/step'
      ])
    })
  })

  it('records no public intent for a no-op and rolls back content, revision, receipt, history and intent together', async () => {
    let fail = false
    const { journey, invoke, edit, state } = fixture({
      checkpoint: async (point) => {
        if (point === 'before_commit' && fail)
          throw new Error('controlled rollback')
      }
    })
    journey.status = 'published'
    const noop = await invoke(
      edit([{ type: 'typography_set', blockId: 'text', content: 'Original' }])
    )
    expect(noop.status).toBe(200)
    expect(state().events).toHaveLength(0)
    expect((await noop.json()).data.publicDelivery).toBeUndefined()
    expect(
      state().effects.filter((effect) => effect.kind === 'public_revalidation')
    ).toHaveLength(0)
    const before = structuredClone(state())
    fail = true
    expect((await invoke(edit())).status).toBe(403)
    expect(state()).toEqual(before)
  })

  it('denies legacy writer version before preparing an execution and protected published output after disable', async () => {
    const { journey, invoke, edit, db } = fixture()
    journey.status = 'published'
    const request = edit()
    expect((await invoke(request, {}, 'read', undefined, '1')).status).toBe(403)
    expect(db.mcpEditExecution.create).not.toHaveBeenCalled()
    const { data } = await (await invoke(request)).json()
    expect(data.publicDelivery).toBeDefined()
    journey.aiEditingEnabled = false
    expect((await invoke(request)).status).toBe(403)
    expect(
      (await invoke(request, {}, 'output', fingerprint(data))).status
    ).toBe(403)
    expect(db.mcpEditOperation.create).toHaveBeenCalledOnce()
  })

  it.each([
    'disabled',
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

  it.each([false, true])(
    'reads siblings independently in preflight and commit, late video: %s',
    async (lateVideo) => {
      const { db, invoke, edit, state } = fixture({
        checkpoint: async (point) => {
          if (point !== 'after_accept') return
          expect(siblingReads()).toBe(1)
          if (lateVideo)
            state().blocks.push({
              ...emptyBlock('journey', 'VideoBlock', 'late-video'),
              parentBlockId: 'card',
              parentOrder: 2
            } as unknown as Block)
        }
      })
      const siblingReads = () =>
        db.block.findMany.mock.calls.filter(
          ([args]) => args?.where?.parentBlockId === 'card'
        ).length
      const response = await invoke(
        edit(
          ['first', 'second'].map((key) => ({
            type: 'block_add',
            key,
            cardId: 'card',
            placement: { position: 'end' },
            block: { kind: 'spacer' }
          }))
        )
      )
      expect(siblingReads()).toBe(2)
      expect(response.status).toBe(lateVideo ? 403 : 200)
      if (lateVideo) {
        expect(await response.json()).toMatchObject({
          error: 'VALIDATION_FAILED'
        })
        expect(state().revision).toBe(1n)
        expect(state().history).toHaveLength(0)
        expect(
          state().blocks.some(({ typename }) => typename === 'SpacerBlock')
        ).toBe(false)
        return
      }
      expect(state().revision).toBe(3n)
      expect(state().history).toHaveLength(1)
      expect(
        state().blocks.filter(({ typename }) => typename === 'SpacerBlock')
      ).toHaveLength(2)
    }
  )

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

  describe('video-only Card layouts', () => {
    const source = {
      source: 'internal',
      videoId: 'film',
      languageId: '529'
    } as const
    const settings = {
      startAt: 10,
      endAt: 30,
      autoplay: false,
      muted: true,
      objectFit: 'fit'
    } as const

    function videoFixture() {
      const current = fixture({}, true)
      vi.mocked(resolveEditMedia).mockResolvedValue({
        requiresMediaLibrary: false,
        website: false,
        sources: new Map([
          [
            mediaSourceKey(source),
            {
              kind: 'video',
              source: 'internal',
              videoId: 'film',
              videoVariantLanguageId: '529',
              title: 'Controlled video',
              description: null,
              image: null,
              duration: 60,
              subtitleLanguageIds: [],
              subtitleStatus: 'ready'
            }
          ]
        ])
      })
      return current
    }

    it.each(
      [undefined, true, false].flatMap((fullscreen) =>
        [false, true].map((structural) => ({ fullscreen, structural }))
      )
    )(
      'preserves video playback and routes through fullscreen $fullscreen changes and history, structural: $structural',
      async ({ fullscreen, structural }) => {
        const { invoke, edit, state, db } = videoFixture()
        const created = await invoke(
          edit([
            {
              type: 'step_add',
              key: 'video_step',
              cardKey: 'video_card',
              placement: { position: 'end' },
              card: fullscreen === undefined ? undefined : { fullscreen },
              content: [{ key: 'video', content: { kind: 'video' } }]
            },
            {
              type: 'video_source_set',
              block: { local: 'video' },
              source,
              settings
            },
            {
              type: 'step_default_set',
              step: { local: 'video_step' },
              destination: { id: 'step' }
            }
          ])
        )
        expect(created.status).toBe(200)
        const { data: receipt } = await created.json()
        const readCard = () =>
          db.block.findUnique({ where: { id: receipt.idMap.video_card } })
        const readVideo = () =>
          db.block.findUnique({
            where: { id: receipt.idMap.video },
            include: { action: true }
          })
        expect(await readCard()).toMatchObject({
          fullscreen: fullscreen ?? true
        })
        const savedVideo = structuredClone(await readVideo())
        expect(savedVideo).toMatchObject({
          ...settings,
          videoId: 'film',
          videoVariantLanguageId: '529',
          action: { blockId: 'step', parentStepId: receipt.idMap.video_step }
        })
        for (const nextLayout of [!(fullscreen ?? true), fullscreen ?? true]) {
          const changed = await invoke(
            edit([
              {
                type: 'card_set',
                blockId: receipt.idMap.video_card,
                fullscreen: nextLayout
              },
              ...(structural
                ? [
                    {
                      type: 'step_position_set' as const,
                      step: { id: receipt.idMap.video_step },
                      x: nextLayout ? 1000 : 2000,
                      y: 0
                    }
                  ]
                : [])
            ])
          )
          expect(changed.status).toBe(200)
          const { data: saved } = await changed.json()
          expect(await readCard()).toMatchObject({ fullscreen: nextLayout })
          expect(await readVideo()).toEqual(savedVideo)
          for (const tool of ['journey_undo', 'journey_redo'] as const) {
            const restored = await invoke({
              tool,
              input: {
                journeyId: 'journey',
                expectedRevision: state().revision.toString(),
                idempotencyKey: randomUUID(),
                entryId: saved.historyId
              }
            })
            expect(restored.status).toBe(200)
            expect(await readCard()).toMatchObject({
              fullscreen: tool === 'journey_undo' ? !nextLayout : nextLayout
            })
            expect(await readVideo()).toEqual(savedVideo)
            expect(
              state().blocks.find(
                (block) => block.id === receipt.idMap.video_step
              )
            ).toMatchObject({ nextBlockId: 'step' })
          }
        }
      }
    )

    async function placedVideoFixture(fullscreen: boolean) {
      const current = videoFixture()
      const created = await current.invoke(
        current.edit([
          {
            type: 'step_add',
            key: 'video_step',
            cardKey: 'video_card',
            placement: { position: 'end' },
            card: { fullscreen },
            content: [{ key: 'video', content: { kind: 'video' } }]
          }
        ])
      )
      expect(created.status).toBe(200)
      const { data: receipt } = await created.json()
      return { ...current, ids: receipt.idMap as Record<string, string> }
    }

    it.each(
      [null, 0].flatMap((parentOrder) =>
        [false, true].map((structural) => ({ parentOrder, structural }))
      )
    )(
      'rejects Expanded for a referenced video cover with order $parentOrder, structural: $structural',
      async ({ parentOrder, structural }) => {
        const { invoke, edit, state, db, ids } = await placedVideoFixture(false)
        await db.block.update({
          where: { id: ids.video_card },
          data: { coverBlockId: ids.video }
        })
        await db.block.update({
          where: { id: ids.video },
          data: { parentOrder }
        })
        const before = structuredClone(state())
        const changed = await invoke(
          edit([
            { type: 'card_set', blockId: ids.video_card, fullscreen: true },
            ...(structural
              ? [
                  {
                    type: 'step_position_set' as const,
                    step: { id: ids.video_step },
                    x: 1000,
                    y: 0
                  }
                ]
              : [])
          ])
        )
        expect(changed.status).toBe(403)
        expect(await changed.json()).toMatchObject({
          error: 'VALIDATION_FAILED'
        })
        expect(state()).toEqual(before)
      }
    )

    it.each(
      [null, 0].flatMap((parentOrder) =>
        (['journey_undo', 'journey_redo'] as const).map((tool) => ({
          parentOrder,
          tool
        }))
      )
    )(
      'rejects $tool restoring Expanded after a video becomes the cover with order $parentOrder',
      async ({ parentOrder, tool }) => {
        const { invoke, edit, state, db, ids } = await placedVideoFixture(
          tool === 'journey_undo'
        )
        const changed = await invoke(
          edit([
            {
              type: 'card_set',
              blockId: ids.video_card,
              fullscreen: tool === 'journey_redo'
            }
          ])
        )
        expect(changed.status).toBe(200)
        const { data: saved } = await changed.json()
        const historyRequest = (
          historyTool: 'journey_undo' | 'journey_redo'
        ): ReadRequest => ({
          tool: historyTool,
          input: {
            journeyId: 'journey',
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID(),
            entryId: saved.historyId
          }
        })
        if (tool === 'journey_redo')
          expect((await invoke(historyRequest('journey_undo'))).status).toBe(
            200
          )
        await db.block.update({
          where: { id: ids.video_card },
          data: { coverBlockId: ids.video }
        })
        await db.block.update({
          where: { id: ids.video },
          data: { parentOrder }
        })
        const before = structuredClone(state())
        const restored = await invoke(historyRequest(tool))
        expect(restored.status).toBe(403)
        expect(await restored.json()).toMatchObject({
          error: 'VALIDATION_FAILED'
        })
        expect(state()).toEqual(before)
      }
    )

    it.each(['undo', 'redo'] as const)(
      'rejects %s of a video cover restoration after a human changes the Card to Expanded',
      async (direction) => {
        const { invoke, edit, state, db } = videoFixture()
        await db.block.update({
          where: { id: 'card' },
          data: { fullscreen: false }
        })
        const attached = await invoke(
          edit([
            {
              type: 'media_slot_set',
              target: { owner: { id: 'card' }, slot: 'cover' },
              media: { kind: 'video', source }
            }
          ])
        )
        expect(attached.status).toBe(200)
        const { data: addition } = await attached.json()
        const coverId = state().blocks.find(
          ({ id }) => id === 'card'
        )!.coverBlockId
        let entryId: string = addition.historyId
        const restore = (
          tool: 'journey_undo' | 'journey_redo'
        ): ReadRequest => ({
          tool,
          input: {
            journeyId: 'journey',
            entryId,
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID()
          }
        })
        if (direction === 'redo') {
          expect((await invoke(restore('journey_undo'))).status).toBe(200)
        } else {
          const cleared = await invoke(
            edit([
              {
                type: 'media_slot_clear',
                target: { owner: { id: 'card' }, slot: 'cover' }
              }
            ])
          )
          expect(cleared.status).toBe(200)
          const { data: removal } = await cleared.json()
          entryId = removal.historyId
        }
        await db.block.update({
          where: { id: 'card' },
          data: { fullscreen: true }
        })
        const before = structuredClone(state())
        const historyRequest: ReadRequest = {
          tool: 'journey_history',
          input: { journeyId: 'journey' }
        }
        const description = historyResult.parse(
          (await (await invoke(historyRequest)).json()).data
        )
        expect(description.entries).toContainEqual(
          expect.objectContaining({
            entryId,
            state: direction,
            eligible: false
          })
        )
        const tool = direction === 'undo' ? 'journey_undo' : 'journey_redo'
        const rejected = await invoke(restore(tool))
        expect((await rejected.json()).data.code).toBe('HISTORY_CONFLICT')
        expect(state()).toEqual(before)
        const after = historyResult.parse(
          (await (await invoke(historyRequest)).json()).data
        )
        expect(after).toEqual(description)

        await db.block.update({
          where: { id: 'card' },
          data: { fullscreen: false }
        })
        const contained = historyResult.parse(
          (await (await invoke(historyRequest)).json()).data
        )
        expect(contained.entries).toContainEqual(
          expect.objectContaining({ entryId, state: direction, eligible: true })
        )
        expect((await invoke(restore(tool))).status).toBe(200)
        expect(state().blocks.find(({ id }) => id === 'card')).toMatchObject({
          fullscreen: false,
          coverBlockId: coverId
        })
        expect(state().blocks.find(({ id }) => id === coverId)).toMatchObject({
          deletedAt: null,
          typename: 'VideoBlock',
          videoId: 'film'
        })
        expect(state().revision).toBeGreaterThan(before.revision)
      }
    )

    it('adds a ready video to a previously saved empty Contained Card', async () => {
      const { invoke, edit, state, db } = videoFixture()
      const created = await invoke(
        edit([
          {
            type: 'step_add',
            key: 'video_step',
            cardKey: 'video_card',
            placement: { position: 'end' },
            card: { fullscreen: false },
            content: []
          }
        ])
      )
      expect(created.status).toBe(200)
      const { data: receipt } = await created.json()
      const added = await invoke(
        edit([
          {
            type: 'block_add',
            key: 'video',
            card: { id: receipt.idMap.video_card },
            placement: { position: 'end' },
            content: { kind: 'video' }
          },
          {
            type: 'video_source_set',
            block: { local: 'video' },
            source,
            settings
          },
          {
            type: 'step_default_set',
            step: { id: receipt.idMap.video_step },
            destination: { id: 'step' }
          }
        ])
      )
      expect(added.status).toBe(200)
      const { data: saved } = await added.json()
      expect(
        await db.block.findUnique({ where: { id: receipt.idMap.video_card } })
      ).toMatchObject({ fullscreen: false })
      expect(
        await db.block.findUnique({
          where: { id: saved.idMap.video },
          include: { action: true }
        })
      ).toMatchObject({
        ...settings,
        videoId: 'film',
        action: { blockId: 'step' }
      })
      expect(state().history).toHaveLength(2)
      const savedVideo = structuredClone(
        state().blocks.find((block) => block.id === saved.idMap.video)
      )
      for (const tool of ['journey_undo', 'journey_redo'] as const) {
        const restored = await invoke({
          tool,
          input: {
            journeyId: 'journey',
            expectedRevision: state().revision.toString(),
            idempotencyKey: randomUUID(),
            entryId: saved.historyId
          }
        })
        expect(restored.status).toBe(200)
        expect(
          await db.block.findUnique({ where: { id: receipt.idMap.video_card } })
        ).toMatchObject({ fullscreen: false })
        if (tool === 'journey_redo')
          expect(
            state().blocks.find((block) => block.id === saved.idMap.video)
          ).toMatchObject({
            ...savedVideo,
            action: { ...savedVideo!.action, updatedAt: expect.any(Date) }
          })
      }
    })

    it.each([null, 0])(
      'allows legacy and typed ordinary content beside a video cover with order %s',
      async (parentOrder) => {
        const { invoke, edit, state, db } = videoFixture()
        expect(
          (
            await invoke(
              edit([{ type: 'card_set', blockId: 'card', fullscreen: false }])
            )
          ).status
        ).toBe(200)
        const attached = await invoke(
          edit([
            {
              type: 'media_slot_set',
              target: { owner: { id: 'card' }, slot: 'cover' },
              media: { kind: 'video', source }
            }
          ])
        )
        expect(attached.status).toBe(200)
        const coverId = state().blocks.find(
          (block) => block.id === 'card'
        )!.coverBlockId!
        await db.block.update({ where: { id: coverId }, data: { parentOrder } })
        for (const legacy of [true, false]) {
          const added = await invoke(
            edit([
              legacy
                ? {
                    type: 'block_add',
                    key: 'copy',
                    cardId: 'card',
                    placement: { position: 'end' },
                    block: { kind: 'typography', content: 'Supporting copy' }
                  }
                : {
                    type: 'block_add',
                    key: 'copy',
                    card: { id: 'card' },
                    placement: { position: 'end' },
                    content: { kind: 'typography', content: 'More copy' }
                  }
            ])
          )
          expect(added.status).toBe(200)
          const { data } = await added.json()
          expect(
            state().blocks.find((block) => block.id === data.idMap.copy)
          ).toMatchObject({
            typename: 'TypographyBlock',
            parentBlockId: 'card'
          })
          expect(
            state().blocks.find((block) => block.id === coverId)
          ).toMatchObject({
            typename: 'VideoBlock',
            autoplay: true,
            muted: true
          })
        }
        expect(state().history).toHaveLength(4)
      }
    )

    it.each(
      [false, true].flatMap((initialFullscreen) =>
        [false, true].map((coverFirst) => ({ initialFullscreen, coverFirst }))
      )
    )(
      'saves a Contained video cover with ordinary content from fullscreen $initialFullscreen, cover first: $coverFirst',
      async ({ initialFullscreen, coverFirst }) => {
        const { invoke, edit, state } = videoFixture()
        expect(
          (
            await invoke(
              edit([
                {
                  type: 'card_set',
                  blockId: 'card',
                  fullscreen: initialFullscreen
                }
              ])
            )
          ).status
        ).toBe(200)
        const ordinaryContent = structuredClone(
          state().blocks.filter(
            (block) =>
              block.parentBlockId === 'card' && block.parentOrder !== null
          )
        )
        const commands: EditInput['commands'] = [
          { type: 'card_set', blockId: 'card', fullscreen: false },
          {
            type: 'media_slot_set',
            target: { slot: 'cover', owner: { id: 'card' } },
            media: { kind: 'video', source }
          }
        ]
        const attached = await invoke(
          edit(coverFirst ? commands.reverse() : commands)
        )
        expect(attached.status).toBe(200)
        const { data: saved } = await attached.json()
        const card = state().blocks.find((block) => block.id === 'card')!
        expect(card).toMatchObject({
          fullscreen: false,
          coverBlockId: expect.any(String)
        })
        const cover = structuredClone(
          state().blocks.find((block) => block.id === card.coverBlockId)
        )
        expect(cover).toMatchObject({
          typename: 'VideoBlock',
          parentOrder: null,
          videoId: 'film',
          autoplay: true,
          muted: true,
          subtitleLanguageId: null,
          showGeneratedSubtitles: false
        })
        expect(
          state().blocks.filter((block) =>
            ordinaryContent.some(({ id }) => id === block.id)
          )
        ).toEqual(ordinaryContent)
        for (const structural of [false, true]) {
          const before = structuredClone(state())
          const rejected = await invoke(
            edit([
              { type: 'card_set', blockId: 'card', fullscreen: true },
              ...(structural
                ? [
                    {
                      type: 'step_position_set' as const,
                      step: { id: 'step' },
                      x: 1000,
                      y: 0
                    }
                  ]
                : [])
            ])
          )
          expect(rejected.status).toBe(403)
          expect(await rejected.json()).toMatchObject({
            error: 'VALIDATION_FAILED'
          })
          expect(state()).toEqual(before)
        }
        for (const tool of ['journey_undo', 'journey_redo'] as const) {
          const restored = await invoke({
            tool,
            input: {
              journeyId: 'journey',
              expectedRevision: state().revision.toString(),
              idempotencyKey: randomUUID(),
              entryId: saved.historyId
            }
          })
          expect(restored.status).toBe(200)
          expect(
            state().blocks.find((block) => block.id === 'card')
          ).toMatchObject({
            fullscreen: tool === 'journey_undo' ? initialFullscreen : false,
            coverBlockId: tool === 'journey_undo' ? null : cover!.id
          })
          expect(
            state().blocks.filter((block) =>
              ordinaryContent.some(({ id }) => id === block.id)
            )
          ).toEqual(ordinaryContent)
        }
      }
    )

    it.each([
      { fullscreen: false, settings: {}, accepted: true },
      { fullscreen: true, settings: {}, accepted: false },
      { fullscreen: false, settings: { autoplay: false }, accepted: false },
      { fullscreen: false, settings: { muted: false }, accepted: false },
      {
        fullscreen: false,
        settings: { subtitleLanguageId: '529' },
        accepted: false
      },
      {
        fullscreen: false,
        settings: { showGeneratedSubtitles: true },
        accepted: false
      }
    ])(
      'retains video-cover playback constraints: %j',
      async ({ fullscreen, settings: coverSettings, accepted }) => {
        const { invoke, edit, state } = videoFixture()
        const created = await invoke(
          edit([
            {
              type: 'step_add',
              key: 'cover_step',
              cardKey: 'cover_card',
              placement: { position: 'end' },
              card: { fullscreen },
              content: []
            }
          ])
        )
        expect(created.status).toBe(200)
        const { data: receipt } = await created.json()
        const before = structuredClone(state())
        const attached = await invoke(
          edit([
            {
              type: 'media_slot_set',
              target: {
                owner: { id: receipt.idMap.cover_card },
                slot: 'cover'
              },
              media: { kind: 'video', source, settings: coverSettings }
            }
          ])
        )
        expect(attached.status).toBe(accepted ? 200 : 403)
        if (!accepted) {
          expect(await attached.json()).toMatchObject({
            error: 'VALIDATION_FAILED'
          })
          expect(state()).toEqual(before)
          return
        }
        const coverId = state().blocks.find(
          (block) => block.id === receipt.idMap.cover_card
        )!.coverBlockId
        expect(
          state().blocks.find((block) => block.id === coverId)
        ).toMatchObject({
          typename: 'VideoBlock',
          videoId: 'film',
          parentOrder: null,
          autoplay: true,
          muted: true
        })
      }
    )
  })

  it.each(
    (['typography', 'button', 'spacer'] as const).flatMap((kind) =>
      (['before', 'after'] as const).flatMap((position) =>
        [true, false].flatMap((legacy) =>
          [true, false].map((fullscreen) => ({
            kind,
            position,
            legacy,
            fullscreen
          }))
        )
      )
    )
  )(
    'rejects $kind insertion $position a standalone video without partial saves, legacy: $legacy, fullscreen: $fullscreen',
    async ({ kind, position, legacy, fullscreen }) => {
      const { invoke, edit, state } = fixture()
      const created = await invoke(
        edit([
          {
            type: 'step_add',
            key: 'watch',
            cardKey: 'watch_card',
            card: { fullscreen },
            placement: { position: 'end' },
            content: [{ key: 'video', content: { kind: 'video' } }]
          }
        ])
      )
      expect(created.status).toBe(200)
      const { data } = await created.json()
      const before = structuredClone(state())
      const response = await invoke(
        edit([
          {
            type: 'typography_set',
            blockId: 'text',
            content: 'Must not persist'
          },
          legacy
            ? {
                type: 'block_add',
                key: 'sibling',
                cardId: data.idMap.watch_card,
                placement:
                  position === 'before'
                    ? { position: 'before', blockId: data.idMap.video }
                    : { position: 'after', blockId: data.idMap.video },
                block:
                  kind === 'typography'
                    ? { kind, content: 'Supporting copy' }
                    : kind === 'button'
                      ? { kind, label: 'Continue' }
                      : { kind: 'spacer' }
              }
            : {
                type: 'block_add',
                key: 'sibling',
                card: { id: data.idMap.watch_card },
                placement: { position, anchor: { id: data.idMap.video } },
                content: { kind }
              }
        ])
      )
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({
        error: 'VALIDATION_FAILED'
      })
      expect(state()).toEqual(before)
    }
  )

  it.each([true, false])(
    'replaces all foreground content with a standalone video in one save, fullscreen: %s',
    async (fullscreen) => {
      const { invoke, edit, state } = fixture()
      const saved = await invoke(
        edit([
          { type: 'block_remove', block: { id: 'text' } },
          { type: 'block_remove', block: { id: 'sibling' } },
          { type: 'card_set', blockId: 'card', fullscreen },
          {
            type: 'block_add',
            key: 'video',
            card: { id: 'card' },
            placement: { position: 'end' },
            content: { kind: 'video' }
          }
        ])
      )
      expect(saved.status).toBe(200)
      const { data } = await saved.json()
      expect(
        state().blocks.filter(
          (block) => block.parentBlockId === 'card' && !block.deletedAt
        )
      ).toMatchObject([
        { id: data.idMap.video, typename: 'VideoBlock', parentOrder: 0 }
      ])
      expect(state().history).toHaveLength(1)
    }
  )

  it('rejects a video added to existing ordinary content without partial saves', async () => {
    const { invoke, edit, state } = fixture()
    const before = structuredClone(state())
    const response = await invoke(
      edit([
        {
          type: 'typography_set',
          blockId: 'text',
          content: 'Must not persist'
        },
        {
          type: 'block_add',
          key: 'video',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: { kind: 'video' }
        }
      ])
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'VALIDATION_FAILED' })
    expect(state()).toEqual(before)
  })

  it.each([undefined, true, false])(
    'rejects mixed video Cards with fullscreen %s without changing content, revision or history',
    async (fullscreen) => {
      const { invoke, edit, state } = fixture()
      const before = structuredClone(state())
      const response = await invoke(
        edit([
          {
            type: 'typography_set',
            blockId: 'text',
            content: 'Must not persist'
          },
          {
            type: 'step_add',
            key: 'new',
            cardKey: 'new_card',
            card: fullscreen === undefined ? undefined : { fullscreen },
            placement: { position: 'end' },
            content: [
              { key: 'video', content: { kind: 'video' } },
              { key: 'text', content: { kind: 'typography' } },
              { key: 'continue', content: { kind: 'button' } }
            ]
          },
          {
            type: 'step_default_set',
            step: { local: 'new' },
            destination: { id: 'step' }
          }
        ])
      )
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({
        error: 'VALIDATION_FAILED'
      })
      expect(state()).toEqual(before)
    }
  )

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

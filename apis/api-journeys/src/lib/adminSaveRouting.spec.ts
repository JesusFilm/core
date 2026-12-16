import { createHash } from 'node:crypto'

import { parse } from 'graphql'
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended'

import type { Prisma, PrismaClient } from '@core/prisma/journeys/client'

import { getClient } from '../../test/client'
import { prismaMock } from '../../test/prismaMock'

import { adminActionScope } from './adminActionScope'

vi.mock(
  './recalculateJourneyCustomizable/recalculateJourneyCustomizable',
  () => ({
    recalculateJourneyCustomizable: vi.fn()
  })
)

describe('ordinary save routing', () => {
  const transactions: Array<DeepMockProxy<PrismaClient>> = []
  let keys = new Set<string>()
  const events: Prisma.JourneyEditEventCreateManyInput[] = []
  function transaction() {
    const tx = mockDeep<PrismaClient>()
    tx.journey.findUniqueOrThrow.mockResolvedValue({
      teamId: 'at-edit-team'
    } as never)
    tx.journeyAdminAction.createMany.mockImplementation((args) => {
      const data = args!.data as Prisma.JourneyAdminActionCreateManyInput
      const key = JSON.stringify([data.journeyId, data.actionHash])
      if (keys.has(key)) return Promise.resolve({ count: 0 }) as never
      keys.add(key)
      return Promise.resolve({ count: 1 }) as never
    })
    tx.journeyEditEvent.createMany.mockImplementation((args) => {
      const rows = Array.isArray(args!.data) ? args!.data : [args!.data]
      events.push(...rows)
      return Promise.resolve({ count: rows.length }) as never
    })
    transactions.push(tx)
    return tx
  }
  const journey = {
    id: 'owner',
    template: false,
    status: 'draft',
    userJourneys: [],
    team: { userTeams: [{ userId: 'testUserId', role: 'manager' }] }
  }
  const block = {
    id: 'text',
    typename: 'TypographyBlock',
    journeyId: 'owner',
    content: 'before',
    settings: {},
    action: null,
    journey
  }

  beforeEach(() => {
    transactions.length = 0
    keys = new Set()
    events.length = 0
    prismaMock.journey.findUnique.mockResolvedValue(journey as never)
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const tx of [prismaMock, ...transactions]) {
      for (const method of [
        'create',
        'createMany',
        'upsert',
        'update',
        'updateMany',
        'delete',
        'deleteMany',
        'findUnique'
      ] as const) {
        expect(tx.journeySaveCounts[method]).not.toHaveBeenCalled()
      }
      for (const [statement] of tx.$executeRaw.mock.calls) {
        expect(
          'sql' in statement ? statement.sql : statement.join('')
        ).not.toMatch(/JourneySaveCounts|JourneyAdminAction/)
      }
    }
  })

  const textDocument = parse(`mutation {
    typographyBlockUpdate(id: "text", input: { content: "after" }) {
      ... on TypographyBlock { content }
    }
  }`)
  const linkDocument = parse(`mutation {
    blockUpdateLinkAction(id: "button", input: { url: "https://example.com" }) { url }
  }`)
  function client(clientName: string, actionId?: string, kind?: string) {
    return getClient({
      headers: {
        authorization: 'token',
        'x-graphql-client-name': clientName,
        ...(actionId ? { 'x-journey-admin-action-id': actionId } : {}),
        ...(kind ? { 'x-journey-admin-action-kind': kind } : {})
      },
      context: { currentUser: { id: 'testUserId' } }
    })
  }

  it('saves repeated Admin actions and preserves authenticated action context with committed events', async () => {
    const tx = transaction()
    const hashes: Array<string | undefined> = []
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx))
    prismaMock.block.findFirst.mockResolvedValue(block as never)
    for (const _ of [1, 2, 3]) {
      tx.block.findUnique
        .mockResolvedValueOnce(block as never)
        .mockResolvedValueOnce({ ...block, content: 'after' } as never)
    }
    tx.block.update.mockImplementation(() => {
      hashes.push(adminActionScope.getStore()?.actionHash)
      return Promise.resolve({ ...block, content: 'after' }) as never
    })
    const actionId = '8d504d34-0d93-408c-b494-ac49f7e42920'
    for (const id of [
      actionId,
      actionId,
      '36346347-2daf-40e5-8ca7-9b65c4b08769'
    ]) {
      const result = await client(
        'journeys-admin',
        id
      )({ document: textDocument })
      expect(result).toEqual({
        data: { typographyBlockUpdate: { content: 'after' } }
      })
    }
    expect(events).toEqual([
      expect.objectContaining({
        creatorId: 'testUserId',
        journeyId: 'owner',
        teamId: 'at-edit-team',
        source: 'admin',
        kind: 'update'
      }),
      expect.objectContaining({ source: 'admin', kind: 'update' })
    ])
    expect(tx.block.update).toHaveBeenCalledTimes(3)
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(3)
    expect(hashes[0]).toBe(
      createHash('sha256')
        .update(JSON.stringify(['testUserId', actionId]))
        .digest('hex')
    )
    expect(hashes[1]).toBe(hashes[0])
    expect(hashes[2]).not.toBe(hashes[0])
    expect(adminActionScope.getStore()).toBeUndefined()
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(tx.journeySaveCounts.update).not.toHaveBeenCalled()
    expect(events).toHaveLength(2)
  })

  it.each([
    ['8d504d34-0d93-408c-b494-ac49f7e42920', 'undo', 'undo', 1],
    ['8d504d34-0d93-408c-b494-ac49f7e42920', 'redo', 'redo', 1],
    ['8d504d34-0d93-408c-b494-ac49f7e42920', 'mcp', 'update', 1],
    ['8d504d34-0d93-408c-b494-ac49f7e42920', undefined, 'update', 1],
    ['invalid', 'undo', 'undo', 2],
    [undefined, 'invalid', 'update', 2],
    [undefined, undefined, 'update', 2]
  ])(
    'validates ID %s and metadata %s independently',
    async (id, kind, expectedKind, count) => {
      const tx = transaction()
      prismaMock.$transaction.mockImplementation(async (callback) =>
        callback(tx)
      )
      prismaMock.block.findFirst.mockResolvedValue(block as never)
      tx.block.update.mockResolvedValue({ ...block, content: 'after' } as never)
      for (const _ of [1, 2]) {
        tx.block.findUnique
          .mockResolvedValueOnce(block as never)
          .mockResolvedValueOnce({ ...block, content: 'after' } as never)
        expect(
          await client(
            'mcp',
            id,
            kind
          )({ document: textDocument })
        ).not.toHaveProperty('errors')
      }
      expect(events).toHaveLength(count)
      expect(events).toEqual(
        Array.from({ length: count }, () =>
          expect.objectContaining({
            source: 'admin',
            kind: expectedKind,
            creatorId: 'testUserId'
          })
        )
      )
    }
  )

  it('preserves fresh standalone identities for ordinary mutations from either client header', async () => {
    const tx = transaction()
    const hashes: Array<string | undefined> = []
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx))
    prismaMock.block.findFirst.mockResolvedValue(block as never)
    tx.block.update.mockImplementation(() => {
      hashes.push(adminActionScope.getStore()?.actionHash)
      return Promise.resolve({ ...block, content: 'after' }) as never
    })
    for (const name of ['mcp', 'journeys-admin']) {
      tx.block.findUnique
        .mockResolvedValueOnce(block as never)
        .mockResolvedValueOnce({ ...block, content: 'after' } as never)
      expect(await client(name)({ document: textDocument })).not.toHaveProperty(
        'errors'
      )
    }
    expect(hashes).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.stringMatching(/^[a-f0-9]{64}$/)
    ])
    expect(new Set(hashes).size).toBe(2)
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(events).toHaveLength(2)
  })

  it.each(['journeys-admin', 'automated-caller', 'mcp'])(
    'saves shared text from client header %s without legacy writes',
    async (name) => {
      const tx = transaction()
      prismaMock.$transaction.mockImplementation(async (callback) =>
        callback(tx)
      )
      prismaMock.block.findFirst.mockResolvedValue(block as never)
      const after = { ...block, content: 'after' }
      tx.block.findUnique
        .mockResolvedValueOnce(block as never)
        .mockResolvedValueOnce(after as never)
      tx.block.update.mockResolvedValue(after as never)
      const result = await client(name)({ document: textDocument })
      expect(result).toEqual({
        data: { typographyBlockUpdate: { content: 'after' } }
      })
      expect(tx.$executeRaw).not.toHaveBeenCalled()
      expect(prismaMock.block.update).not.toHaveBeenCalled()
      expect(prismaMock.$executeRaw).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'saves a direct link mutation when changed=%s without legacy writes',
    async (changed) => {
      const tx = transaction()
      prismaMock.$transaction.mockImplementation(async (callback) =>
        callback(tx)
      )
      prismaMock.block.findUnique.mockResolvedValue({
        ...block,
        id: 'button',
        typename: 'ButtonBlock'
      } as never)
      tx.action.createMany.mockResolvedValue({ count: 0 })
      const after = { parentBlockId: 'button', url: 'https://example.com' }
      tx.action.findUnique
        .mockResolvedValueOnce({
          ...after,
          url: changed ? 'https://old.example.com' : after.url
        } as never)
        .mockResolvedValueOnce(after as never)
      tx.action.upsert.mockResolvedValue(after as never)
      const result = await client('automated-caller')({
        document: linkDocument
      })
      expect(result).toEqual({
        data: { blockUpdateLinkAction: { url: after.url } }
      })
      expect(tx.$executeRaw).not.toHaveBeenCalled()
      expect(prismaMock.action.upsert).not.toHaveBeenCalled()
      expect(prismaMock.$executeRaw).not.toHaveBeenCalled()
    }
  )

  it('does not start a save transaction after permission denial', async () => {
    prismaMock.block.findFirst.mockResolvedValue({
      ...block,
      journey: { ...journey, team: { userTeams: [] } }
    } as never)
    const result = await client('journeys-admin')({ document: textDocument })
    expect(result).toMatchObject({
      errors: [
        expect.objectContaining({
          message: 'user is not allowed to update block'
        })
      ]
    })
    expect(events).toHaveLength(0)
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled()
  })

  it('deletes only the live block when two requests authorize before either transaction', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'))
    let storedBlock = {
      ...block,
      parentBlockId: null,
      parentOrder: 0,
      deletedAt: null as Date | null
    }
    prismaMock.block.findFirst.mockResolvedValue({ ...storedBlock } as never)
    const tx = transaction()
    tx.block.findUnique.mockImplementation(
      () => Promise.resolve({ ...storedBlock }) as never
    )
    tx.block.findMany.mockImplementation(
      () =>
        Promise.resolve(
          storedBlock.deletedAt == null ? [{ ...storedBlock }] : []
        ) as never
    )
    tx.block.update.mockImplementation(() => {
      storedBlock = { ...storedBlock, deletedAt: new Date() }
      return Promise.resolve({ ...storedBlock }) as never
    })
    tx.journey.update.mockImplementation(() => {
      vi.advanceTimersByTime(1000)
      return Promise.resolve(journey) as never
    })

    let releaseTransactions: () => void = vi.fn()
    const bothAuthorized = new Promise<void>((resolve) => {
      releaseTransactions = resolve
    })
    let transactionCount = 0
    let previousTransaction: Promise<unknown> = Promise.resolve()
    prismaMock.$transaction.mockImplementation(async (callback) => {
      transactionCount += 1
      if (transactionCount === 2) releaseTransactions()
      const result = previousTransaction.then(async () => {
        await bothAuthorized
        return await callback(tx)
      })
      previousTransaction = result.catch(() => undefined)
      return await result
    })

    const document = parse('mutation { blockDelete(id: "text") { id } }')
    const results = await Promise.all([
      client('journeys-admin')({ document }),
      client('automated-caller')({ document })
    ])

    expect(prismaMock.block.findFirst).toHaveBeenCalledTimes(2)
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(tx.block.update).toHaveBeenCalledTimes(1)
    expect(tx.journey.update).toHaveBeenCalledTimes(1)
    expect(storedBlock.deletedAt).toEqual(new Date('2026-12-02T00:00:00Z'))
    expect(results[0]).toEqual({ data: { blockDelete: [] } })
    expect(results[1]).toMatchObject({
      errors: [
        { message: 'block not found', extensions: { code: 'NOT_FOUND' } }
      ]
    })
    expect(prismaMock.block.update).not.toHaveBeenCalled()
  })

  it('keeps recursive duplication reads and writes inside the resolver transaction', async () => {
    const tx = transaction()
    const original = {
      ...block,
      id: 'step',
      typename: 'StepBlock',
      parentBlockId: null,
      parentOrder: 0,
      nextBlockId: null,
      action: null
    }
    const duplicate = { ...original, id: 'copy', parentOrder: 1 }
    prismaMock.block.findFirst.mockResolvedValue(original as never)
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx))
    tx.block.findUnique.mockResolvedValue(original as never)
    tx.block.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([original, duplicate] as never)
    tx.block.create.mockResolvedValue(duplicate as never)
    tx.block.update.mockResolvedValue(duplicate as never)
    const result = await client('journeys-admin')({
      document: parse(`mutation {
      blockDuplicate(id: "step", idMap: [{ oldId: "step", newId: "copy" }]) { id }
    }`)
    })
    expect(result).not.toHaveProperty('errors')
    expect(tx.block.create).toHaveBeenCalledOnce()
    expect(tx.block.update).toHaveBeenCalled()
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(prismaMock.block.create).not.toHaveBeenCalled()
    expect(prismaMock.block.update).not.toHaveBeenCalled()
  })

  it.each([
    ['button', 'label: "Continue"'],
    ['card', ''],
    ['icon', ''],
    ['image', 'alt: "Synthetic image"'],
    ['multiselect', ''],
    ['multiselectOption', 'label: "Option"'],
    ['radioOption', 'label: "Option"'],
    ['radioQuestion', ''],
    ['signUp', 'submitLabel: "Submit"'],
    ['spacer', ''],
    ['step', ''],
    ['textResponse', 'label: "Answer"'],
    ['typography', 'content: "Created"'],
    ['video', 'videoId: "video"']
  ])(
    'saves %s block creation with one committed event',
    async (kind, fields) => {
      const tx = transaction()
      const typename = kind[0].toUpperCase() + kind.slice(1) + 'Block'
      prismaMock.$transaction.mockImplementation(async (callback) =>
        callback(tx)
      )
      prismaMock.block.findFirst.mockResolvedValue(block as never)
      tx.block.findMany.mockResolvedValue([])
      tx.block.create.mockResolvedValue({
        ...block,
        id: 'created',
        typename
      } as never)
      const parent = kind === 'step' ? '' : 'parentBlockId: "parent"'
      const mutation = kind + 'BlockCreate'
      const result = await client('journeys-admin')({
        document: parse(
          'mutation { ' +
            mutation +
            '(input: { journeyId: "owner" ' +
            parent +
            ' ' +
            fields +
            ' }) { id } }'
        )
      })
      expect(result).toEqual({ data: { [mutation]: { id: 'created' } } })
      expect(events).toEqual([
        expect.objectContaining({
          journeyId: 'owner',
          source: 'admin',
          kind: 'add'
        })
      ])
      expect(tx.block.create).toHaveBeenCalledOnce()
      expect(tx.journey.update).toHaveBeenCalledOnce()
      expect(prismaMock.block.create).not.toHaveBeenCalled()
      expect(prismaMock.$transaction).toHaveBeenCalledOnce()
    }
  )

  it('removes an action with committed events', async () => {
    const tx = transaction()
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx))
    prismaMock.block.findUnique.mockResolvedValue({
      ...block,
      typename: 'ButtonBlock'
    } as never)
    tx.action.deleteMany.mockResolvedValue({ count: 1 })
    const result = await client('journeys-admin')({
      document: parse('mutation { blockDeleteAction(id: "text") { id } }')
    })
    expect(result).toEqual({ data: { blockDeleteAction: { id: 'text' } } })
    expect(tx.action.deleteMany).toHaveBeenCalledWith({
      where: { parentBlockId: 'text' }
    })
  })

  it.each(['journeyTheme', 'chatButton'] as const)(
    'creates %s without modifying legacy storage',
    async (entity) => {
      const tx = transaction()
      prismaMock.$transaction.mockImplementation(async (callback) =>
        callback(tx)
      )
      tx.journeyTheme.findUnique.mockResolvedValue(null)
      prismaMock.chatButton.findMany.mockResolvedValue([])
      tx[entity].create.mockResolvedValue({
        id: 'created',
        journeyId: 'owner'
      } as never)
      const mutation = entity + 'Create'
      const args =
        entity === 'journeyTheme'
          ? 'input: { journeyId: "owner", headerFont: "Arial" }'
          : 'journeyId: "owner"'
      const result = await client('journeys-admin')({
        document: parse('mutation { ' + mutation + '(' + args + ') { id } }')
      })
      expect(result).toEqual({ data: { [mutation]: { id: 'created' } } })
      expect(events).toEqual([
        expect.objectContaining({
          journeyId: 'owner',
          source: 'admin',
          kind: 'add'
        })
      ])
      expect(tx[entity].create).toHaveBeenCalledOnce()
      expect(prismaMock.$transaction).toHaveBeenCalledOnce()
    }
  )
})

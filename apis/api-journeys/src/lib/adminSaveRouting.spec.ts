import { parse } from 'graphql'
import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { getClient } from '../../test/client'
import { prismaMock } from '../../test/prismaMock'

vi.mock(
  './recalculateJourneyCustomizable/recalculateJourneyCustomizable',
  () => ({
    recalculateJourneyCustomizable: vi.fn()
  })
)

describe('ordinary save routing', () => {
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
    prismaMock.journey.findUnique.mockResolvedValue(journey as never)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const textDocument = parse(`mutation {
    typographyBlockUpdate(id: "text", input: { content: "after" }) {
      ... on TypographyBlock { content }
    }
  }`)
  const linkDocument = parse(`mutation {
    blockUpdateLinkAction(id: "button", input: { url: "https://example.com" }) { url }
  }`)
  function client(clientName: string, actionId?: string) {
    return getClient({
      headers: {
        authorization: 'token',
        'x-graphql-client-name': clientName,
        ...(actionId ? { 'x-journey-admin-action-id': actionId } : {})
      },
      context: { currentUser: { id: 'testUserId' } }
    })
  }

  it('deduplicates two separately committed mutations for one authorized action and counts a later update', async () => {
    const keys = new Set<string>()
    const tx = mockDeep<PrismaClient>()
    tx.journeyAdminAction.createMany.mockImplementation((args) => {
      const { actionHash } = args?.data as { actionHash: string }
      if (keys.has(actionHash)) return Promise.resolve({ count: 0 }) as never
      keys.add(actionHash)
      return Promise.resolve({ count: 1 }) as never
    })
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx))
    prismaMock.block.findFirst.mockResolvedValue(block as never)
    for (const _ of [1, 2, 3]) {
      tx.block.findUnique
        .mockResolvedValueOnce(block as never)
        .mockResolvedValueOnce({ ...block, content: 'after' } as never)
    }
    tx.block.update.mockResolvedValue({ ...block, content: 'after' } as never)
    const actionId = '8d504d34-0d93-408c-b494-ac49f7e42920'
    await client('journeys-admin', actionId)({ document: textDocument })
    await client('journeys-admin', actionId)({ document: textDocument })
    expect(tx.journeySaveCounts.update).toHaveBeenCalledTimes(1)
    await client(
      'journeys-admin',
      '36346347-2daf-40e5-8ca7-9b65c4b08769'
    )({ document: textDocument })
    expect(tx.journeySaveCounts.update).toHaveBeenCalledTimes(2)
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(3)
    expect([...keys]).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.stringMatching(/^[a-f0-9]{64}$/)
    ])
  })

  it('counts standalone saves with fresh identities while retaining other client attribution', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.journeyAdminAction.createMany.mockResolvedValue({ count: 1 })
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx))
    prismaMock.block.findFirst.mockResolvedValue(block as never)
    tx.block.update.mockResolvedValue({ ...block, content: 'after' } as never)
    for (const name of ['mcp', 'journeys-admin']) {
      tx.block.findUnique
        .mockResolvedValueOnce(block as never)
        .mockResolvedValueOnce({ ...block, content: 'after' } as never)
      await client(name)({ document: textDocument })
    }
    expect(
      tx.journeySaveCounts.update.mock.calls.map(([args]) => args.data)
    ).toEqual([
      { adminActionCount: { increment: 1 } },
      { adminActionCount: { increment: 1 } }
    ])
    const hashes = tx.journeyAdminAction.createMany.mock.calls.map(
      ([args]) => (args?.data as { actionHash: string }).actionHash
    )
    expect(new Set(hashes).size).toBe(2)
  })

  it.each(['journeys-admin', 'automated-caller', 'mcp'])(
    'routes a shared text save from client header %s to Admin only',
    async (name) => {
      const tx = mockDeep<PrismaClient>()
      tx.journeyAdminAction.createMany.mockResolvedValue({ count: 0 })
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
      expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['owner', 1n, 0n])
      expect(prismaMock.block.update).not.toHaveBeenCalled()
      expect(prismaMock.$executeRaw).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'captures a direct link mutation only when changed=%s',
    async (changed) => {
      const tx = mockDeep<PrismaClient>()
      tx.journeyAdminAction.createMany.mockResolvedValue({ count: 0 })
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
      expect(tx.$executeRaw).toHaveBeenCalledTimes(changed ? 1 : 0)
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
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled()
  })

  it('counts only the live deletion when two requests authorize before either transaction', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'))
    let storedBlock = {
      ...block,
      parentBlockId: null,
      parentOrder: 0,
      deletedAt: null as Date | null
    }
    prismaMock.block.findFirst.mockResolvedValue({ ...storedBlock } as never)
    const tx = mockDeep<PrismaClient>()
    tx.journeyAdminAction.createMany.mockResolvedValue({ count: 0 })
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
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1)
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['owner', 1n, 0n])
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
    const tx = mockDeep<PrismaClient>()
    tx.journeyAdminAction.createMany.mockResolvedValue({ count: 0 })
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
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['owner', 1n, 0n])
    expect(prismaMock.block.create).not.toHaveBeenCalled()
    expect(prismaMock.block.update).not.toHaveBeenCalled()
  })
})

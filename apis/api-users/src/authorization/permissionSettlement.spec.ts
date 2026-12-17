import { randomUUID } from 'node:crypto'

import { mockDeep } from 'vitest-mock-extended'

import {
  type Prisma,
  type PrismaClient
} from '@core/prisma/users/authorizationClient'
import { fingerprint, readTransportRequest } from '@core/yoga/mcp/readContract'

import type { AuthConfig } from './config'
import { createPermissionAuthority } from './permissions'
import { captureGates, lockGates } from './store'

function prismaResult<T>(value: T): Prisma.PrismaPromise<T> {
  return Object.defineProperty(Promise.resolve(value), Symbol.toStringTag, {
    value: 'PrismaPromise'
  }) as Prisma.PrismaPromise<T>
}

function fixture() {
  const db = mockDeep<PrismaClient>()
  type Gate = { id: string; open: boolean; generation: number }
  type Change = Prisma.PermissionChangeGetPayload<Record<string, never>>
  const gates = new Map<string, Gate>()
  const changes = new Map<string, Change>()
  const participant = {
    status: 'accepted',
    gates: [{ id: 'journey:synthetic', generation: 0 }]
  }
  let now = new Date('2026-12-01T00:00:00Z')
  db.$transaction.mockImplementation(
    async (operation: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      operation(db)
  )
  db.$executeRaw.mockResolvedValue(0)
  db.$queryRaw.mockImplementation(((
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => {
    if (strings.join('').includes('generation, open'))
      return prismaResult([gates.get(String(values[0]))])
    return prismaResult([{ time: now }])
  }) as typeof db.$queryRaw)
  db.authorizationGate.createMany.mockImplementation(
    ({ data } = { data: [] }) => {
      for (const entry of Array.isArray(data) ? data : [data])
        if (!gates.has(entry.id))
          gates.set(entry.id, { id: entry.id, open: true, generation: 0 })
      return prismaResult({ count: gates.size })
    }
  )
  db.authorizationGate.findMany.mockImplementation(() =>
    prismaResult(structuredClone([...gates.values()]))
  )
  db.authorizationGate.upsert.mockImplementation(({ where }) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    const gate = gates.get(where.id!) ?? {
      id: where.id!,
      open: true,
      generation: 0
    }
    gates.set(gate.id, gate)
    return prismaResult(gate)
  })
  db.authorizationGate.updateMany.mockImplementation(({ data }) => {
    for (const gate of gates.values()) {
      gate.open = data.open as boolean
      gate.generation++
    }
    return prismaResult({ count: gates.size })
  })
  db.readPermit.findMany.mockImplementation(({ where } = {}) =>
    prismaResult(
      (participant.status === 'accepted' && !where?.id
        ? [{ ...participant, id: 'protected-output' }]
        : []) as unknown as Awaited<ReturnType<typeof db.readPermit.findMany>>
    )
  )
  db.permissionChange.findUnique.mockImplementation(
    ({ where }) => prismaResult(changes.get(where.id!) ?? null) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  )
  db.permissionChange.findUniqueOrThrow.mockImplementation(
    ({ where }) => prismaResult(changes.get(where.id!)!) // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
  )
  db.permissionChange.create.mockImplementation(({ data }) => {
    const change = {
      ...data,
      gateCount: null,
      gateIdsHash: null,
      outcome: null,
      completedAt: null
    } as Change
    changes.set(change.id, change)
    return prismaResult(change)
  })
  db.permissionChange.update.mockImplementation(({ where, data }) => {
    const change = changes.get(where.id!)! // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
    Object.assign(change, data)
    return prismaResult(change)
  })
  db.retiredAccount.findMany.mockResolvedValue([])
  const secret = 'synthetic-journeys-permission-secret-10763'
  const authority = createPermissionAuthority(
    { AUTH_PERMISSION_JOURNEYS_SECRET: secret } as AuthConfig,
    db
  )
  const call = (action: string, body: unknown) =>
    authority(`/internal/permissions/${action}`, `Bearer ${secret}`, body)
  return {
    db,
    gates,
    participant,
    call,
    authority,
    advance: () => {
      now = new Date('2036-12-01T00:00:00Z')
    }
  }
}

describe('AI editing permission settlement', () => {
  it('closes admission and final acceptance until the controlled accepted participant settles', async () => {
    const f = fixture()
    const captured = await captureGates(f.db, ['journey:synthetic'])
    const changeId = randomUUID()
    await expect(
      f.call('begin', {
        changeId,
        gateIds: ['journey:synthetic'],
        intentHash: fingerprint({ enabled: false })
      })
    ).resolves.toMatchObject({ status: 'pending' })
    await expect(captureGates(f.db, ['journey:synthetic'])).rejects.toThrow(
      'Authorization unavailable'
    )
    await expect(lockGates(f.db, captured)).rejects.toThrow(
      'Authorization changed'
    )
    f.advance()
    await expect(f.call('status', { changeId })).resolves.toMatchObject({
      status: 'pending'
    })
    await expect(
      f.call('complete', { changeId, outcome: 'committed' })
    ).resolves.toMatchObject({ status: 'pending' })
    f.participant.status = 'delivered'
    await expect(f.call('status', { changeId })).resolves.toMatchObject({
      status: 'ready'
    })
    await expect(
      f.call('complete', { changeId, outcome: 'committed' })
    ).resolves.toMatchObject({ status: 'complete' })
    await expect(lockGates(f.db, captured)).rejects.toThrow(
      'Authorization changed'
    )
    await expect(captureGates(f.db, ['journey:synthetic'])).resolves.toEqual([
      { id: 'journey:synthetic', generation: 2 }
    ])
    await f.call('complete', { changeId, outcome: 'committed' })
    expect(f.gates.get('journey:synthetic')?.generation).toBe(2)
  })

  it('denies a forged coordinator credential before accessing protected records', async () => {
    const f = fixture()
    await expect(
      f.authority('/internal/permissions/begin', 'Bearer forged', {})
    ).rejects.toThrow('Access denied')
    expect(f.db.$transaction).not.toHaveBeenCalled()
  })

  it('does not negotiate dynamic policies or expose the human setting to an MCP transport', () => {
    for (const request of [
      {
        stage: 'read',
        authoringContractVersion: '3',
        request: { tool: 'journeys_list', input: {} }
      },
      {
        stage: 'read',
        policyVersion: 'dynamic-journeys-v1',
        request: { tool: 'journeys_list', input: {} }
      },
      {
        stage: 'authoring',
        request: {
          tool: 'journeyAiEditingSet',
          input: { id: 'synthetic', enabled: true }
        }
      },
      {
        stage: 'authoring',
        request: {
          tool: 'journey_edit',
          input: { journeyId: 'synthetic', aiEditingEnabled: true }
        }
      }
    ])
      expect(readTransportRequest.safeParse(request).success).toBe(false)
  })
})

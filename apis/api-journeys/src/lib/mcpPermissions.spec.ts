import { initContextCache } from '@pothos/core'
import {
  GraphQLBoolean,
  GraphQLError,
  type GraphQLFieldConfigArgumentMap,
  GraphQLList,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
  execute,
  parse
} from 'graphql'
import { mockDeep } from 'vitest-mock-extended'

import {
  Prisma,
  type PrismaClient,
  deferJourneyTransactionEffect,
  journeyTransactionScope,
  transactionScopedJourneyClient
} from '@core/prisma/journeys/client'
import { prisma as usersDb } from '@core/prisma/users/client'

import { journeyWithAcl } from '../../test/journeyWithAcl'
import type { AuthenticatedContext } from '../schema/authScopes'
import { enqueueTemplateSite } from '../workers/plausible/templateSite'
import { enqueueShortLinkDeletes } from '../workers/shortlinkDelete/queue'

import {
  changeJourneyAiEditing,
  journeyAiEditingInput
} from './journeyAiEditing'
import {
  type PermissionActor,
  coordinateJourneyPermissionMutations,
  coordinatedPermissionMutations,
  createJourneyPermissionCoordinator,
  journeyPermissionsEnvironment
} from './mcpPermissions'
import { deleteUnusedMedia } from './mediaCleanup/mediaCleanup'

vi.mock('@core/prisma/users/client', () => ({
  prisma: { user: { findUnique: vi.fn(), findFirst: vi.fn() } }
}))
vi.mock('../workers/shortlinkDelete/queue', () => ({
  enqueueShortLinkDeletes: vi.fn(async () => undefined)
}))
vi.mock('./mediaCleanup/mediaCleanup', async () => ({
  ...(await vi.importActual('./mediaCleanup/mediaCleanup')),
  deleteUnusedMedia: vi.fn(async () => ({
    deletedMuxVideos: 0,
    deletedCloudflareImages: 0
  }))
}))

type Execution = Prisma.McpPermissionExecutionGetPayload<Record<string, never>>
const context: AuthenticatedContext = {
  ...initContextCache(),
  type: 'authenticated',
  user: {
    id: 'manager',
    firstName: 'Manager',
    email: 'manager@example.com',
    emailVerified: true
  },
  currentRoles: []
}
const actor: PermissionActor = {
  user: context.user,
  createdAt: '2026-01-01T00:00:00Z'
}
const config = {
  authorityUrl: 'http://localhost:4011',
  authoritySecret: 'p'.repeat(32)
}
const invitationFields = [
  'userTeamInviteAcceptAll',
  'userInviteAcceptAll'
] as const
type InvitationField = (typeof invitationFields)[number]

function prismaResult<T>(value: T | Promise<T>): Prisma.PrismaPromise<T> {
  return Object.defineProperty(Promise.resolve(value), Symbol.toStringTag, {
    value: 'PrismaPromise'
  }) as Prisma.PrismaPromise<T>
}

function barrier() {
  let resume!: () => void
  const promise = new Promise<void>((resolve) => {
    resume = resolve
  })
  return { promise, resume }
}

function fixture() {
  const raw = mockDeep<PrismaClient>()
  const db = raw
  const rows = new Map<string, Execution>()
  vi.mocked(usersDb.user.findUnique).mockResolvedValue({
    id: 'manager-record',
    email: null
  } as Awaited<ReturnType<typeof usersDb.user.findUnique>>)
  vi.mocked(usersDb.user.findFirst).mockResolvedValue({
    email: 'verified-owner@example.com'
  } as Awaited<ReturnType<typeof usersDb.user.findFirst>>)
  vi.mocked(enqueueShortLinkDeletes).mockReset().mockResolvedValue(undefined)
  vi.mocked(deleteUnusedMedia)
    .mockReset()
    .mockResolvedValue({ deletedMuxVideos: 0, deletedCloudflareImages: 0 })
  raw.$transaction.mockImplementation((async (operation: unknown) =>
    typeof operation === 'function'
      ? operation(raw)
      : Promise.all(
          operation as Promise<unknown>[]
        )) as typeof raw.$transaction)
  raw.$queryRaw.mockResolvedValue([])
  raw.$executeRaw.mockResolvedValue(0)
  raw.block.findMany.mockResolvedValue([])
  raw.qrCode.findMany.mockResolvedValue([])
  raw.mcpPermissionExecution.findFirst.mockImplementation(({ where } = {}) =>
    prismaResult(
      [...rows.values()].find((row) =>
        typeof where?.intentHash === 'string'
          ? row.intentHash === where.intentHash &&
            typeof where.status === 'object' &&
            Array.isArray(where.status.in) &&
            where.status.in.includes(row.status)
          : row.actorId === where?.actorId &&
            row.actorCreatedAt === where?.actorCreatedAt &&
            (where?.status === 'committed'
              ? row.status === 'committed'
              : ['prepared', 'failed'].includes(row.status))
      ) ?? null
    )
  )
  raw.journey.findMany.mockResolvedValue([])
  raw.userTeamInvite.findMany.mockResolvedValue([])
  raw.userInvite.findMany.mockResolvedValue([])
  raw.userRole.findUnique.mockResolvedValue(null)
  raw.mcpPermissionExecution.create.mockImplementation(({ data }) => {
    const row = {
      ...data,
      createdAt: new Date(),
      completedAt: null,
      reportedAt: null,
      status: 'prepared'
    } as Execution
    rows.set(row.id, row)
    return prismaResult(row)
  })
  raw.mcpPermissionExecution.findUniqueOrThrow.mockImplementation(
    ({ where }) => {
      const row = rows.get(String(where.id))
      if (!row) throw new Error('No execution')
      return prismaResult(row)
    }
  )
  raw.mcpPermissionExecution.findUnique.mockImplementation(({ where }) =>
    prismaResult(rows.get(String(where.id)) ?? null)
  )
  raw.mcpPermissionExecution.findMany.mockImplementation(({ where } = {}) =>
    prismaResult(
      [...rows.values()]
        .filter(({ id, reportedAt }) => {
          if (reportedAt) return false
          if (typeof where?.id === 'string') return id === where.id
          if (
            where?.id &&
            typeof where.id === 'object' &&
            typeof where.id.gt === 'string'
          )
            return id > where.id.gt
          return true
        })
        .sort((left, right) => left.id.localeCompare(right.id))
    )
  )
  raw.mcpPermissionExecution.update.mockImplementation(({ where, data }) => {
    const row = rows.get(String(where.id))!
    Object.assign(row, data)
    return prismaResult(row)
  })
  raw.mcpPermissionExecution.updateMany.mockImplementation(
    ({ where, data }) => {
      const row = rows.get(typeof where?.id === 'string' ? where.id : '')
      if (!row || row.status !== where?.status)
        return prismaResult({ count: 0 })
      Object.assign(row, data)
      return prismaResult({ count: 1 })
    }
  )
  raw.userTeam.findUnique.mockResolvedValue({
    id: 'membership',
    userId: 'member',
    teamId: 'team',
    role: 'member',
    team: { id: 'team', userTeams: [{ userId: 'manager', role: 'manager' }] }
  } as unknown as Awaited<ReturnType<PrismaClient['userTeam']['findUnique']>>)
  let status = 'ready'
  let failReports = false
  const requests: Array<{ action: string; body: Record<string, unknown> }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, request: RequestInit) => {
      const action = new URL(url).pathname.split('/').at(-1)!
      const body = JSON.parse(
        typeof request.body === 'string' ? request.body : '{}'
      ) as Record<string, unknown>
      requests.push({ action, body })
      if (action === 'complete' && failReports)
        throw new Error('Report unavailable')
      return Response.json({
        changeId: body.changeId,
        status:
          action === 'complete'
            ? body.outcome === 'committed'
              ? 'complete'
              : 'failed'
            : status,
        ...(action === 'complete' ? { outcome: body.outcome } : {})
      })
    })
  )
  const readActor = vi.fn(async () => actor)
  const coordinator = createJourneyPermissionCoordinator(
    config,
    db,
    undefined,
    readActor
  )
  const writes = vi.fn(async () => ({ value: 'changed' }))
  const aiEditingWrites = vi.fn(
    async (
      _parent: unknown,
      args: Record<string, unknown>,
      current: AuthenticatedContext
    ) => changeJourneyAiEditing(db, journeyAiEditingInput.parse(args), current)
  )
  const AiEditingResult = new GraphQLObjectType({
    name: 'AiEditingResult',
    fields: {
      journeyId: { type: GraphQLString },
      enabled: { type: GraphQLBoolean },
      generation: { type: GraphQLString },
      revision: { type: GraphQLString },
      status: { type: GraphQLString },
      changeId: { type: GraphQLString }
    }
  })
  const Result = new GraphQLObjectType({
    name: 'PermissionResult',
    fields: { value: { type: GraphQLString } }
  })
  function schemaFor(value = coordinator) {
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: { ok: { type: GraphQLString } }
      }),
      mutation: new GraphQLObjectType({
        name: 'Mutation',
        fields: Object.fromEntries(
          coordinatedPermissionMutations.map((name) => {
            const mutationArgs: GraphQLFieldConfigArgumentMap = {
              id: { type: GraphQLString }
            }
            if (name === 'journeyAiEditingSet')
              Object.assign(mutationArgs, {
                enabled: { type: GraphQLBoolean },
                expectedRevision: { type: GraphQLString },
                expectedGeneration: { type: GraphQLString },
                requestId: { type: GraphQLString }
              })
            return [
              name,
              {
                type:
                  name === 'journeyAiEditingSet'
                    ? AiEditingResult
                    : name === 'userTeamInviteAcceptAll' ||
                        name === 'userInviteAcceptAll'
                      ? new GraphQLList(Result)
                      : Result,
                args: mutationArgs,
                resolve:
                  name === 'journeyAiEditingSet' ? aiEditingWrites : writes
              }
            ]
          })
        )
      })
    })
    coordinateJourneyPermissionMutations(schema, value)
    return schema
  }
  return {
    raw,
    db,
    rows,
    coordinator,
    readActor,
    requests,
    writes,
    aiEditingWrites,
    schemaFor,
    setPending: () => {
      status = 'pending'
    },
    setReady: () => {
      status = 'ready'
    },
    failReports: () => {
      failReports = true
    },
    restoreReports: () => {
      failReports = false
    }
  }
}

function setInvitations(
  f: ReturnType<typeof fixture>,
  field: InvitationField,
  resourceIds: string[]
) {
  if (field === 'userTeamInviteAcceptAll') {
    f.raw.userTeamInvite.findMany.mockResolvedValue(
      resourceIds.map((teamId) => ({ teamId })) as Awaited<
        ReturnType<PrismaClient['userTeamInvite']['findMany']>
      >
    )
    return
  }
  f.raw.userInvite.findMany.mockResolvedValue(
    resourceIds.map((journeyId) => ({ journeyId })) as Awaited<
      ReturnType<PrismaClient['userInvite']['findMany']>
    >
  )
}

describe('cooperative permission mutations', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(invitationFields)(
    'returns an empty %s result without closing gates or running the resolver',
    async (field) => {
      const f = fixture()
      f.raw.userTeamInvite.findMany.mockResolvedValue([])
      f.raw.userInvite.findMany.mockResolvedValue([])

      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).resolves.toEqual([])

      expect(f.requests).toEqual([])
      expect(f.rows.size).toBe(0)
      expect(f.writes).not.toHaveBeenCalled()
      const lookup =
        field === 'userTeamInviteAcceptAll'
          ? f.raw.userTeamInvite.findMany
          : f.raw.userInvite.findMany
      expect(lookup).toHaveBeenCalledWith({
        where: {
          email: 'manager@example.com',
          acceptedAt: null,
          removedAt: null
        },
        select:
          field === 'userTeamInviteAcceptAll'
            ? { teamId: true }
            : { journeyId: true }
      })
    }
  )

  it.each(invitationFields)(
    'decides empty %s from the admission transaction rather than a preliminary lookup',
    async (field) => {
      const f = fixture()
      const tx = mockDeep<Prisma.TransactionClient>()
      tx.$executeRaw.mockResolvedValue(0)
      tx.mcpPermissionExecution.findFirst.mockResolvedValue(null)
      tx.userRole.findUnique.mockResolvedValue(null)
      tx.userTeamInvite.findMany.mockResolvedValue([])
      tx.userInvite.findMany.mockResolvedValue([])
      tx.journey.findMany.mockResolvedValue([])
      f.raw.userTeamInvite.findMany.mockRejectedValue(
        new Error('Outside admission')
      )
      f.raw.userInvite.findMany.mockRejectedValue(
        new Error('Outside admission')
      )
      f.raw.$transaction.mockImplementation(async (operation: unknown) =>
        (operation as (database: Prisma.TransactionClient) => Promise<unknown>)(
          tx
        )
      )
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).resolves.toEqual([])
      expect(f.raw.userTeamInvite.findMany).not.toHaveBeenCalled()
      expect(f.raw.userInvite.findMany).not.toHaveBeenCalled()
      expect(f.requests).toEqual([])
      expect(f.writes).not.toHaveBeenCalled()
    }
  )

  it('denies public callers and current identities without email before an empty result', async () => {
    const f = fixture()
    const result = await execute({
      schema: f.schemaFor(),
      document: parse('mutation { userTeamInviteAcceptAll { value } }'),
      contextValue: { type: 'public' }
    })
    expect(result.errors?.[0].extensions.code).toBe('FORBIDDEN')
    expect(f.readActor).not.toHaveBeenCalled()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    for (const field of invitationFields)
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toThrow('not authorized')
    expect(f.requests).toEqual([])
    expect(f.writes).not.toHaveBeenCalled()
  })

  it('keeps concurrent empty Admin initializations out of permission coordination', async () => {
    const f = fixture()
    const schema = f.schemaFor()
    const initialize = () =>
      execute({
        schema,
        document: parse(`mutation AcceptAllInvites {
          userTeamInviteAcceptAll { value }
          userInviteAcceptAll { value }
        }`),
        contextValue: { ...initContextCache(), ...context }
      })
    for (const result of await Promise.all([initialize(), initialize()])) {
      expect(result.errors).toBeUndefined()
      expect(result.data).toEqual({
        userTeamInviteAcceptAll: [],
        userInviteAcceptAll: []
      })
    }
    expect(f.requests).toEqual([])
    expect(f.rows.size).toBe(0)
    expect(f.writes).not.toHaveBeenCalled()
  })

  it.each(invitationFields)(
    'coordinates real %s invitations with a receipt and the captured resources',
    async (field) => {
      const f = fixture()
      setInvitations(f, field, ['invited'])
      const accept = vi.fn(async () => {
        expect(journeyTransactionScope.getStore()).toBe(f.raw)
        expect(f.requests[0]).toMatchObject({ action: 'begin' })
        setInvitations(f, field, [])
        return [{ id: 'accepted' }]
      })
      await expect(
        f.coordinator.run(field, {}, context, accept)
      ).resolves.toEqual([{ id: 'accepted' }])
      expect(accept).toHaveBeenCalledOnce()
      expect([...f.rows.values()][0]).toMatchObject({
        status: 'committed',
        gateIds: [
          'account:manager',
          field === 'userTeamInviteAcceptAll'
            ? 'team:invited'
            : 'journey:invited'
        ],
        reportedAt: expect.any(Date)
      })
      // A response-loss retry sees the consumed invitations and performs no
      // second membership write or authority change.
      await expect(
        f.coordinator.run(field, {}, context, accept)
      ).resolves.toEqual([])
      expect(accept).toHaveBeenCalledOnce()
      expect(f.requests.map(({ action }) => action)).toEqual([
        'begin',
        'complete'
      ])
      expect(f.rows.size).toBe(1)
    }
  )

  it.each(invitationFields)(
    'keeps a prior pending %s execution when its invitations disappear',
    async (field) => {
      const f = fixture()
      setInvitations(f, field, ['invited'])
      f.setPending()
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toMatchObject({
        extensions: { code: 'PERMISSION_CHANGE_PENDING' }
      })
      setInvitations(f, field, [])
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toMatchObject({
        extensions: { code: 'PERMISSION_CHANGE_PENDING' }
      })
      expect(f.rows.size).toBe(1)
      expect([...f.rows.values()][0].status).toBe('prepared')
      expect(f.writes).not.toHaveBeenCalled()
      f.schemaFor()
      f.setReady()
      expect(await f.coordinator.reconcile()).toBe(1)
      expect([...f.rows.values()][0].status).toBe('failed')
      expect(f.writes).not.toHaveBeenCalled()
    }
  )

  it.each(invitationFields)(
    'does not hide a failed %s execution behind an empty result',
    async (field) => {
      const f = fixture()
      setInvitations(f, field, ['invited'])
      f.writes.mockRejectedValueOnce(new Error('Controlled mutation failure'))
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toThrow('Controlled mutation failure')
      setInvitations(f, field, [])
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toMatchObject({
        extensions: { code: 'PERMISSION_CHANGE_FAILED' }
      })
      expect(f.rows.size).toBe(1)
      expect(f.writes).toHaveBeenCalledOnce()
    }
  )

  it.each(invitationFields)(
    'fails closed on an unavailable %s invitation lookup',
    async (field) => {
      const f = fixture()
      const error = new Error('Invitation store unavailable')
      if (field === 'userTeamInviteAcceptAll')
        f.raw.userTeamInvite.findMany.mockRejectedValue(error)
      else f.raw.userInvite.findMany.mockRejectedValue(error)
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toBe(error)
      expect(f.rows.size).toBe(0)
      expect(f.requests).toEqual([])
      expect(f.writes).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['missing email', { ...actor, user: { ...actor.user, email: null } }],
    ['changed identity', { ...actor, user: { ...actor.user, id: 'other' } }],
    ['recreated account', { ...actor, createdAt: 'recreated' }],
    ['revoked session', { ...actor, revocationTime: 'revoked' }],
    [
      'changed email',
      { ...actor, user: { ...actor.user, email: 'new@example.com' } }
    ]
  ] as const)(
    'denies an empty invitation result for %s at admission',
    async (_name, changedActor) => {
      for (const field of invitationFields) {
        const f = fixture()
        f.readActor.mockResolvedValueOnce(actor).mockResolvedValue(changedActor)
        await expect(
          f.coordinator.run(field, {}, context, f.writes)
        ).rejects.toThrow('not authorized')
        expect(f.requests).toEqual([])
        expect(f.rows.size).toBe(0)
        expect(f.writes).not.toHaveBeenCalled()
      }
    }
  )

  it.each(invitationFields)(
    'fails closed when current identity is unavailable for empty %s',
    async (field) => {
      const f = fixture()
      f.readActor
        .mockResolvedValueOnce(actor)
        .mockRejectedValue(new Error('Identity unavailable'))
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toThrow('Identity unavailable')
      expect(f.requests).toEqual([])
      expect(f.writes).not.toHaveBeenCalled()
    }
  )

  it.each(invitationFields)(
    'captures a real %s invitation arriving while admission waits',
    async (field) => {
      const f = fixture()
      const entered = barrier()
      const release = barrier()
      f.raw.$executeRaw.mockImplementationOnce(() => {
        entered.resume()
        return prismaResult(release.promise.then(() => 0))
      })
      const pending = f.coordinator.run(field, {}, context, f.writes)
      await entered.promise
      setInvitations(f, field, ['arrived'])
      release.resume()
      await expect(pending).resolves.toEqual({ value: 'changed' })
      expect(f.writes).toHaveBeenCalledOnce()
      expect(f.requests[0].body.gateIds).toContain(
        field === 'userTeamInviteAcceptAll' ? 'team:arrived' : 'journey:arrived'
      )
      expect([...f.rows.values()][0].status).toBe('committed')
    }
  )

  it.each(invitationFields)(
    'returns empty when a %s invitation is consumed before admission',
    async (field) => {
      const f = fixture()
      setInvitations(f, field, ['consumed'])
      f.raw.$executeRaw.mockImplementationOnce(() => {
        setInvitations(f, field, [])
        return prismaResult(0)
      })
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).resolves.toEqual([])
      expect(f.requests).toEqual([])
      expect(f.rows.size).toBe(0)
      expect(f.writes).not.toHaveBeenCalled()
    }
  )

  it.each(invitationFields)(
    'rejects %s resources arriving after its manifest was captured',
    async (field) => {
      const f = fixture()
      setInvitations(f, field, ['captured'])
      const beforeCreate =
        f.raw.mcpPermissionExecution.create.getMockImplementation()!
      f.raw.mcpPermissionExecution.create.mockImplementationOnce((args) => {
        setInvitations(f, field, ['captured', 'uncaptured'])
        return beforeCreate(args)
      })
      await expect(
        f.coordinator.run(field, {}, context, f.writes)
      ).rejects.toThrow('Permission resources changed')
      expect(f.writes).not.toHaveBeenCalled()
      expect([...f.rows.values()][0].status).toBe('failed')
      expect(f.requests.at(-1)?.body.outcome).toBe('cancelled')
    }
  )

  function serializationConflict(code = 'P2010', originalCode = '40001') {
    return new Prisma.PrismaClientKnownRequestError('Controlled conflict', {
      code,
      clientVersion: '7.4.2',
      meta: {
        driverAdapterError: {
          cause: {
            originalCode,
            kind: 'TransactionWriteConflict'
          }
        }
      }
    })
  }

  it.each(['P2010', 'P2034', 'graphql'])(
    'rebuilds context, effects and callbacks on an aborted %s attempt',
    async (code) => {
      const f = fixture()
      const callbacks = [
        vi.fn(async () => undefined),
        vi.fn(async () => undefined)
      ]
      const contexts: AuthenticatedContext[] = []
      const write = vi.fn(async (fresh: AuthenticatedContext) => {
        const attempt = contexts.length
        contexts.push(fresh)
        expect(deferJourneyTransactionEffect(callbacks[attempt])).toBe(true)
        await enqueueTemplateSite(`attempt-${attempt}`)
        if (!attempt) {
          fresh.user.firstName = 'Aborted mutable context'
          f.raw.userRole.findUnique.mockResolvedValue({
            roles: ['publisher']
          } as Awaited<ReturnType<PrismaClient['userRole']['findUnique']>>)
          const error = serializationConflict(
            code === 'graphql' ? 'P2010' : code
          )
          throw code === 'graphql'
            ? new GraphQLError('Wrapped', { originalError: error })
            : error
        }
        expect(fresh.user.firstName).toBe('Manager')
        expect(fresh.currentRoles).toEqual(['publisher'])
        return { value: 'changed' }
      })
      await expect(
        f.coordinator.run(
          'userTeamUpdate',
          { id: 'membership' },
          context,
          write
        )
      ).resolves.toEqual({ value: 'changed' })
      expect(write).toHaveBeenCalledTimes(2)
      expect(contexts[0]).not.toBe(contexts[1])
      expect(f.readActor).toHaveBeenCalledTimes(3)
      expect(callbacks[0]).not.toHaveBeenCalled()
      expect(callbacks[1]).toHaveBeenCalledOnce()
      expect([...f.rows.values()]).toHaveLength(1)
      expect([...f.rows.values()][0].intent).toMatchObject({
        effects: [{ type: 'templateSite', templateId: 'attempt-1' }]
      })
      expect(f.requests.map(({ action }) => action)).toEqual([
        'begin',
        'complete'
      ])
    }
  )

  it.each([
    new GraphQLError('Forbidden', { extensions: { code: 'FORBIDDEN' } }),
    new Error('Validation failure'),
    new Error('Connection lost during COMMIT'),
    serializationConflict('P2010', '08006'),
    Object.assign(new Error('Untrusted error shape'), { code: 'P2034' }),
    new Prisma.PrismaClientKnownRequestError('Raw query failure', {
      code: 'P2010',
      clientVersion: '7.4.2'
    })
  ])('never retries a rejection or an uncertain error: %s', async (error) => {
    const f = fixture()
    const write = vi.fn(async () => {
      throw error
    })
    await expect(
      f.coordinator.run('userTeamUpdate', { id: 'membership' }, context, write)
    ).rejects.toBe(error)
    expect(write).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.requests.at(-1)?.body.outcome).toBe('cancelled')
  })

  it('bounds serialization retries and leaves the failed execution closed', async () => {
    const f = fixture()
    const error = serializationConflict()
    f.writes.mockRejectedValue(error)
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toBe(error)
    expect(f.writes).toHaveBeenCalledTimes(3)
    const row = [...f.rows.values()][0]
    expect(row.status).toBe('failed')
    expect(f.requests.filter(({ action }) => action === 'begin')).toHaveLength(
      1
    )
    f.schemaFor()
    expect(await f.coordinator.reconcile()).toBe(1)
    expect(f.writes).toHaveBeenCalledTimes(3)
    f.writes.mockResolvedValue({ value: 'recovered' })
    await f.coordinator.retryFailed(row.id, row.intentHash)
    expect([...f.rows.values()]).toHaveLength(1)
    expect(row.status).toBe('committed')
  })

  it('does not retry a serialization-shaped after-commit failure', async () => {
    const f = fixture()
    const callback = vi.fn(async () => {
      throw serializationConflict()
    })
    const write = vi.fn(async () => {
      deferJourneyTransactionEffect(callback)
      return { value: 'committed' }
    })
    await expect(
      f.coordinator.run('userTeamUpdate', { id: 'membership' }, context, write)
    ).rejects.toThrow('Controlled conflict')
    expect(write).toHaveBeenCalledOnce()
    expect(callback).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0].status).toBe('committed')
    expect([...f.rows.values()][0].reportedAt).toBeInstanceOf(Date)
    expect(await f.coordinator.reconcile()).toBe(0)
    expect(write).toHaveBeenCalledOnce()
  })

  it('rechecks current permission resources after a serialization abort', async () => {
    const f = fixture()
    const write = vi.fn(async () => {
      f.raw.userTeam.findUnique.mockResolvedValue(null)
      throw serializationConflict()
    })
    await expect(
      f.coordinator.run('userTeamUpdate', { id: 'membership' }, context, write)
    ).rejects.toThrow('not authorized')
    expect(write).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.requests.map(({ action }) => action)).toEqual([
      'begin',
      'complete'
    ])
    expect(f.requests.at(-1)?.body.outcome).toBe('cancelled')
  })

  it('rechecks external account eligibility after a serialization abort', async () => {
    const f = fixture()
    const write = vi.fn(async () => {
      f.readActor.mockResolvedValue({
        ...actor,
        createdAt: 'recreated account'
      })
      throw serializationConflict()
    })
    await expect(
      f.coordinator.run('userTeamUpdate', { id: 'membership' }, context, write)
    ).rejects.toThrow('Permission actor changed')
    expect(write).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0].status).toBe('failed')
  })

  it('rejects newly discovered invitation resources outside the closed manifest', async () => {
    const f = fixture()
    setInvitations(f, 'userTeamInviteAcceptAll', ['captured-team'])
    const write = vi.fn(async () => {
      f.raw.userTeamInvite.findMany.mockResolvedValue([
        { teamId: 'uncaptured-team' }
      ] as Awaited<ReturnType<PrismaClient['userTeamInvite']['findMany']>>)
      throw serializationConflict()
    })
    await expect(
      f.coordinator.run('userTeamInviteAcceptAll', {}, context, write)
    ).rejects.toThrow('Permission resources changed')
    expect(write).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0]).toMatchObject({
      status: 'failed',
      gateIds: ['account:manager', 'team:captured-team']
    })
    expect(f.requests.filter(({ action }) => action === 'begin')).toHaveLength(
      1
    )
  })

  it('does not execute a mutation after a concurrent executor records failure', async () => {
    const f = fixture()
    f.raw.$queryRaw.mockImplementationOnce(() => {
      for (const row of f.rows.values()) row.status = 'failed'
      return prismaResult([])
    })
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('Permission execution is no longer prepared')
    expect(f.writes).not.toHaveBeenCalled()
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.requests.at(-1)?.body.outcome).toBe('cancelled')
  })

  it('rejects a membership moving outside the resource set while acquiring owner locks', async () => {
    const f = fixture()
    const membership = await f.raw.userTeam.findUnique({
      where: { id: 'membership' }
    })
    if (!membership) throw new Error('Missing fixture membership')
    let locks = 0
    f.raw.$queryRaw.mockImplementation(() => {
      if (++locks === 2)
        f.raw.userTeam.findUnique.mockResolvedValue({
          ...membership,
          teamId: 'moved-team'
        })
      return prismaResult([])
    })
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('Permission resources changed')
    expect(f.writes).not.toHaveBeenCalled()
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.requests.at(-1)?.body.outcome).toBe('cancelled')
  })

  it('reconciles a lost commit response without rerunning the operation', async () => {
    const f = fixture()
    const error = new Error('Connection lost during COMMIT')
    f.raw.$transaction.mockImplementation((async (
      operation: unknown,
      options?: { isolationLevel?: Prisma.TransactionIsolationLevel }
    ) => {
      const value =
        typeof operation === 'function'
          ? await operation(f.raw)
          : await Promise.all(operation as Promise<unknown>[])
      if (options?.isolationLevel === 'Serializable') throw error
      return value
    }) as typeof f.raw.$transaction)
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toBe(error)
    expect(f.writes).toHaveBeenCalledOnce()
    expect([...f.rows.values()]).toHaveLength(1)
    expect([...f.rows.values()][0]).toMatchObject({
      status: 'committed',
      reportedAt: expect.any(Date)
    })
    expect(f.requests.at(-1)?.body.outcome).toBe('committed')
    expect(await f.coordinator.reconcile()).toBe(0)
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it('requires the separate coordinator credential when reads are enabled', () => {
    expect(journeyPermissionsEnvironment({ NODE_ENV: 'test' })).toBeUndefined()
    expect(() =>
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READS_ENABLED: 'true'
      })
    ).toThrow()
    expect(() =>
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READS_ENABLED: 'true',
        MCP_READ_AUTHORITY_URL: config.authorityUrl,
        MCP_PERMISSION_AUTHORITY_SECRET: config.authoritySecret,
        JOURNEYS_MCP_AUTHORITY_SECRET: config.authoritySecret
      })
    ).toThrow('Separate')
  })

  it('checks current Admin authority before closing any gate', async () => {
    const f = fixture()
    f.raw.userTeam.findUnique.mockResolvedValue(null)
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('not authorized')
    expect(f.requests).toEqual([])
    expect(f.rows.size).toBe(0)
    expect(f.writes).not.toHaveBeenCalled()
  })

  it('commits the original resolver and its receipt after drain then reports completion', async () => {
    const f = fixture()
    await f.coordinator.run(
      'userTeamUpdate',
      { id: 'membership' },
      context,
      f.writes
    )
    expect(f.requests.map(({ action }) => action)).toEqual([
      'begin',
      'complete'
    ])
    expect(f.requests[0].body.gateIds).toEqual(['account:manager', 'team:team'])
    expect([...f.rows.values()][0]).toMatchObject({
      status: 'committed',
      actorId: 'manager'
    })
    expect([...f.rows.values()][0].reportedAt).toBeInstanceOf(Date)
    expect(f.writes).toHaveBeenCalledOnce()
    expect(f.raw.$queryRaw).toHaveBeenCalled()
  })

  it('keeps an approved intent pending and replays exactly its one field after restart', async () => {
    const f = fixture()
    f.setPending()
    const result = await execute({
      schema: f.schemaFor(),
      document: parse('mutation {userTeamUpdate(id:"membership"){value}}'),
      contextValue: context
    })
    expect(result.errors?.[0].extensions.code).toBe('PERMISSION_CHANGE_PENDING')
    expect(f.writes).not.toHaveBeenCalled()
    expect([...f.rows.values()][0].status).toBe('prepared')
    expect(f.requests.some(({ action }) => action === 'complete')).toBe(false)
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    expect(await restarted.reconcile()).toBe(0)
    expect([...f.rows.values()][0].status).toBe('prepared')
    f.schemaFor(restarted)
    f.setReady()
    expect(await restarted.reconcile()).toBe(0)
    expect(f.writes).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0].status).toBe('committed')
    expect(await restarted.reconcile()).toBe(0)
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it('retries a lost completion report without repeating the committed mutation', async () => {
    const f = fixture()
    f.failReports()
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('Report unavailable')
    expect([...f.rows.values()][0].status).toBe('committed')
    expect(f.writes).toHaveBeenCalledOnce()
    f.restoreReports()
    expect(await f.coordinator.reconcile()).toBe(0)
    expect(f.writes).toHaveBeenCalledOnce()
    expect([...f.rows.values()][0].reportedAt).toBeInstanceOf(Date)
  })

  it('resumes the committed deletion receipt after restart and rejects changed target state', async () => {
    const f = fixture()
    f.raw.userJourney.findMany.mockResolvedValue([])
    f.raw.userTeam.findMany.mockResolvedValue([])
    f.raw.userJourney.count.mockResolvedValue(0)
    f.raw.userTeam.count.mockResolvedValue(0)
    const result = {
      success: true,
      deletedJourneyIds: ['removed-journey'],
      deletedTeamIds: ['removed-team'],
      deletedUserJourneyIds: ['removed-collaboration'],
      deletedUserTeamIds: ['removed-membership'],
      logs: [
        {
          message: 'Committed',
          level: 'info',
          timestamp: '2026-11-20T00:00:00Z'
        }
      ]
    }
    const operation = vi.fn(async () => result)
    f.failReports()
    await expect(
      f.coordinator.run(
        'userDeleteJourneysConfirm',
        { userId: 'manager' },
        context,
        operation
      )
    ).rejects.toThrow('Report unavailable')
    const receipt = [...f.rows.values()][0]
    expect(receipt.status).toBe('committed')
    f.restoreReports()
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    expect(await restarted.reconcile()).toBe(0)
    await expect(
      restarted.run(
        'userDeleteJourneysConfirm',
        { userId: 'manager' },
        context,
        operation
      )
    ).resolves.toEqual(result)
    expect(operation).toHaveBeenCalledOnce()
    expect(f.rows.size).toBe(1)
    expect(f.requests.filter(({ action }) => action === 'begin')).toHaveLength(
      1
    )
    vi.mocked(usersDb.user.findUnique).mockResolvedValue({
      id: 'recreated-record'
    } as Awaited<ReturnType<typeof usersDb.user.findUnique>>)
    await expect(
      restarted.run(
        'userDeleteJourneysConfirm',
        { userId: 'manager' },
        context,
        operation
      )
    ).rejects.toThrow('target changed')
    vi.mocked(usersDb.user.findUnique).mockResolvedValue({
      id: 'manager-record'
    } as Awaited<ReturnType<typeof usersDb.user.findUnique>>)
    f.raw.userTeam.count.mockResolvedValue(1)
    await expect(
      restarted.run(
        'userDeleteJourneysConfirm',
        { userId: 'manager' },
        context,
        operation
      )
    ).rejects.toThrow('resources changed')
    expect(operation).toHaveBeenCalledOnce()
    expect(f.rows.size).toBe(1)
  })

  it('positively fences a failed mutation and keeps its gates closed for operator reconciliation', async () => {
    const f = fixture()
    f.writes.mockRejectedValue(new Error('Owner mutation failed'))
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('Owner mutation failed')
    expect([...f.rows.values()][0]).toMatchObject({
      status: 'failed',
      reportedAt: null
    })
    expect(f.requests.at(-1)).toMatchObject({
      action: 'complete',
      body: { outcome: 'cancelled' }
    })
    expect(await f.coordinator.reconcile()).toBe(1)
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it('does not execute pending authority for a deleted and recreated actor', async () => {
    const f = fixture()
    f.schemaFor()
    f.setPending()
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toMatchObject({
      extensions: { code: 'PERMISSION_CHANGE_PENDING' }
    })
    f.readActor.mockResolvedValue({
      ...actor,
      createdAt: '2026-11-17T00:00:00Z'
    })
    f.setReady()
    expect(await f.coordinator.reconcile()).toBe(1)
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.writes).not.toHaveBeenCalled()
  })

  it('fails closed when fresh actor eligibility is unavailable after gate closure', async () => {
    const f = fixture()
    f.readActor
      .mockResolvedValueOnce(actor)
      .mockRejectedValue(new Error('Firebase unavailable'))
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('Firebase unavailable')
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.writes).not.toHaveBeenCalled()
    expect(f.requests.at(-1)?.body.outcome).toBe('cancelled')
  })

  it('does not replay an approved human intent after Firebase sign-in revocation', async () => {
    const f = fixture()
    f.schemaFor()
    f.readActor.mockResolvedValue({
      ...actor,
      revocationTime: '2026-01-01T00:00:00Z'
    })
    f.setPending()
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toMatchObject({
      extensions: { code: 'PERMISSION_CHANGE_PENDING' }
    })
    f.readActor.mockResolvedValue({
      ...actor,
      revocationTime: '2026-11-17T00:00:00Z'
    })
    f.setReady()
    expect(await f.coordinator.reconcile()).toBe(1)
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.writes).not.toHaveBeenCalled()
  })

  it('resumes the same failed intent only through an explicit matching operator retry', async () => {
    const f = fixture()
    f.schemaFor()
    f.writes.mockRejectedValueOnce(new Error('Owner temporarily unavailable'))
    await expect(
      f.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        f.writes
      )
    ).rejects.toThrow('temporarily unavailable')
    const row = [...f.rows.values()][0]
    await expect(
      f.coordinator.retryFailed(row.id, 'wrong hash')
    ).rejects.toThrow('state changed')
    expect(row.status).toBe('failed')
    await f.coordinator.retryFailed(row.id, row.intentHash)
    expect(f.writes).toHaveBeenCalledTimes(2)
    expect(row.status).toBe('committed')
    await expect(
      f.coordinator.retryFailed(row.id, row.intentHash)
    ).rejects.toThrow('state changed')
    expect(f.writes).toHaveBeenCalledTimes(2)
  })

  it('replays the anonymous cleanup worker participant after accepted work settles', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    f.setPending()
    await expect(
      f.coordinator.runAnonymousCleanup({
        kind: 'journey',
        id: 'old-journey',
        userId: 'manager',
        userRecordId: 'manager-record',
        cutoffDate: '2026-11-01T00:00:00Z'
      })
    ).rejects.toMatchObject({
      extensions: { code: 'PERMISSION_CHANGE_PENDING' }
    })
    expect(f.writes).not.toHaveBeenCalled()
    expect(f.raw.journey.delete).not.toHaveBeenCalled()
    f.setReady()
    const transactionalDelete = vi.fn(async () => ({ id: 'old-journey' }))
    const tx = {
      mcpPermissionExecution: f.raw.mcpPermissionExecution,
      userRole: f.raw.userRole,
      qrCode: f.raw.qrCode,
      block: f.raw.block,
      journey: {
        findMany: f.raw.journey.findMany,
        delete: transactionalDelete
      },
      $queryRaw: f.raw.$queryRaw
    } as unknown as Prisma.TransactionClient
    f.raw.$transaction.mockImplementation((async (operation: unknown) =>
      typeof operation === 'function'
        ? operation(tx)
        : Promise.all(
            operation as Promise<unknown>[]
          )) as typeof f.raw.$transaction)
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    expect(await restarted.reconcile()).toBe(0)
    expect(f.raw.journey.delete).not.toHaveBeenCalled()
    expect(transactionalDelete).toHaveBeenCalledWith({
      where: {
        id: 'old-journey',
        createdAt: { lt: new Date('2026-11-01T00:00:00Z') },
        userJourneys: { some: { userId: 'manager', role: 'owner' } }
      }
    })
    expect([...f.rows.values()][0].status).toBe('committed')
  })

  it('does not recover anonymous cleanup against an account converted to a real user', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    f.setPending()
    await expect(
      f.coordinator.runAnonymousCleanup({
        kind: 'journey',
        id: 'old-journey',
        userId: 'manager',
        userRecordId: 'manager-record',
        cutoffDate: '2026-11-01T00:00:00Z'
      })
    ).rejects.toThrow('pending accepted work')
    f.readActor.mockResolvedValue(actor)
    f.setReady()
    expect(await f.coordinator.reconcile()).toBe(1)
    expect(f.raw.journey.delete).not.toHaveBeenCalled()
    expect([...f.rows.values()][0].status).toBe('failed')
  })

  it('runs existing shortlink side effects only after the outer receipt commits', async () => {
    const f = fixture()
    const effect = vi.fn(async () => {
      expect([...f.rows.values()][0].status).toBe('committed')
    })
    await f.coordinator.run(
      'userTeamUpdate',
      { id: 'membership' },
      context,
      async () => {
        expect(deferJourneyTransactionEffect(effect)).toBe(true)
        expect(effect).not.toHaveBeenCalled()
        return { value: 'changed' }
      }
    )
    expect(effect).toHaveBeenCalledOnce()
    const failed = fixture()
    const cancelledEffect = vi.fn(async () => undefined)
    await expect(
      failed.coordinator.run(
        'userTeamUpdate',
        { id: 'membership' },
        context,
        async () => {
          deferJourneyTransactionEffect(cancelledEffect)
          throw new Error('Mutation rolled back')
        }
      )
    ).rejects.toThrow('rolled back')
    expect(cancelledEffect).not.toHaveBeenCalled()
  })

  it('joins nested resolver transactions and their model writes to the receipt transaction', async () => {
    const rootUpdate = vi.fn(async () => ({ id: 'root' }))
    const nestedUpdate = vi.fn(async () => ({ id: 'transaction' }))
    const rootTransaction = vi.fn()
    const scoped = transactionScopedJourneyClient({
      journey: { update: rootUpdate },
      $transaction: rootTransaction
    } as unknown as PrismaClient)
    const tx = {
      journey: { update: nestedUpdate }
    } as unknown as Prisma.TransactionClient
    await journeyTransactionScope.run(tx, async () => {
      expect(
        await scoped.journey.update({
          where: { id: 'journey' },
          data: { title: 'changed' }
        })
      ).toEqual({ id: 'transaction' })
      await scoped.$transaction(async (inner) =>
        inner.journey.update({
          where: { id: 'journey' },
          data: { title: 'second' }
        })
      )
      await scoped.$transaction([
        scoped.journey.update({
          where: { id: 'journey' },
          data: { title: 'third' }
        })
      ])
    })
    expect(nestedUpdate).toHaveBeenCalledTimes(3)
    expect(rootUpdate).not.toHaveBeenCalled()
    expect(rootTransaction).not.toHaveBeenCalled()
    await scoped.journey.update({
      where: { id: 'journey' },
      data: { title: 'normal' }
    })
    expect(rootUpdate).toHaveBeenCalledOnce()
  })

  it('keeps coordination active on write-only replicas and rejects incomplete or invalid configuration', () => {
    expect(
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READS_ENABLED: 'false',
        MCP_READ_AUTHORITY_URL: config.authorityUrl,
        MCP_PERMISSION_AUTHORITY_SECRET: config.authoritySecret
      })
    ).toEqual(config)
    expect(
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READ_AUTHORITY_URL: config.authorityUrl,
        MCP_PERMISSION_AUTHORITY_SECRET: config.authoritySecret
      })
    ).toEqual(config)
    expect(() =>
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READS_ENABLED: 'false',
        MCP_READ_AUTHORITY_URL: config.authorityUrl
      })
    ).toThrow()
    expect(() =>
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READS_ENABLED: 'false',
        MCP_PERMISSION_AUTHORITY_SECRET: config.authoritySecret
      })
    ).toThrow()
    expect(() =>
      journeyPermissionsEnvironment({
        NODE_ENV: 'test',
        MCP_READS_ENABLED: 'invalid'
      })
    ).toThrow('Invalid read')
  })

  it('returns the empty invitation snapshot without a later resolver lookup or uncaptured write', async () => {
    const f = fixture()
    f.raw.userTeamInvite.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ teamId: 'new-team' }] as unknown as Awaited<
        ReturnType<PrismaClient['userTeamInvite']['findMany']>
      >)
    await expect(
      f.coordinator.run('userTeamInviteAcceptAll', {}, context, f.writes)
    ).resolves.toEqual([])
    expect(f.raw.userTeamInvite.findMany).toHaveBeenCalledOnce()
    expect(f.requests).toEqual([])
    expect(f.writes).not.toHaveBeenCalled()
    expect(f.rows.size).toBe(0)
  })

  it('reuses an identical active intent when a normal Admin caller retries Pending', async () => {
    const f = fixture()
    f.setPending()
    let firstId: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await f.coordinator.run(
          'userTeamDelete',
          { id: 'membership' },
          context,
          f.writes
        )
      } catch (error) {
        expect(error).toMatchObject({
          extensions: { code: 'PERMISSION_CHANGE_PENDING' }
        })
        const id = (error as { extensions: { changeId: string } }).extensions
          .changeId
        if (!attempt) firstId = id
        else expect(id).toBe(firstId)
      }
    }
    expect(f.rows.size).toBe(1)
    expect(f.raw.$executeRaw).toHaveBeenCalledTimes(2)
    f.setReady()
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    f.schemaFor(restarted)
    expect(await restarted.reconcile()).toBe(0)
    expect(f.writes).toHaveBeenCalledOnce()
    expect(f.rows.size).toBe(1)
    expect([...f.rows.values()][0].reportedAt).toBeInstanceOf(Date)
  })

  it('rejects transfer of a verified owner journey before closing any victim gate', async () => {
    const f = fixture()
    f.raw.userTeam.findMany.mockResolvedValue([
      { teamId: 'own-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['userTeam']['findMany']>>)
    f.raw.journey.findMany.mockResolvedValue([
      {
        id: 'victim-journey',
        teamId: 'victim-team',
        userJourneys: [{ userId: 'victim', role: 'owner' }],
        team: { id: 'victim-team', userTeams: [] }
      }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    await expect(
      f.coordinator.run(
        'journeyTransferFromAnonymous',
        { journeyId: 'victim-journey', teamId: 'foreign-team' },
        context,
        f.writes
      )
    ).rejects.toThrow('not authorized')
    expect(f.rows.size).toBe(0)
    expect(f.requests).toEqual([])
    expect(f.writes).not.toHaveBeenCalled()
  })

  it('captures only eligible transfer fallback teams when a supplied destination is foreign', async () => {
    const f = fixture()
    f.raw.userTeam.findMany.mockResolvedValue([
      { teamId: 'own-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['userTeam']['findMany']>>)
    f.raw.journey.findMany.mockResolvedValue([
      {
        id: 'old-journey',
        teamId: 'old-team',
        userJourneys: [{ userId: 'anonymous-owner', role: 'owner' }],
        team: { id: 'old-team', userTeams: [] }
      }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    vi.mocked(usersDb.user.findFirst).mockResolvedValue({
      email: null
    } as Awaited<ReturnType<typeof usersDb.user.findFirst>>)
    await f.coordinator.run(
      'journeyTransferFromAnonymous',
      { journeyId: 'old-journey', teamId: 'foreign-team' },
      context,
      f.writes
    )
    expect(f.requests[0].body.gateIds).toEqual([
      'account:manager',
      'journey:old-journey',
      'team:old-team',
      'team:own-team'
    ])
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it('retains anonymous cleanup effects in its committed receipt until postcommit recovery finishes', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    f.raw.qrCode.findMany.mockResolvedValue([
      { shortLinkId: 'short-link' }
    ] as unknown as Awaited<ReturnType<PrismaClient['qrCode']['findMany']>>)
    f.raw.block.findMany.mockResolvedValue([
      {
        source: 'mux',
        videoId: 'video',
        src: 'https://imagedelivery.net/hash/image/public'
      }
    ] as unknown as Awaited<ReturnType<PrismaClient['block']['findMany']>>)
    vi.mocked(enqueueShortLinkDeletes).mockImplementation(
      async (_ids, retryOnFailure) => {
        if (retryOnFailure) throw new Error('Shortlink service unavailable')
      }
    )
    await expect(
      f.coordinator.runAnonymousCleanup({
        kind: 'journey',
        id: 'old-journey',
        userId: 'manager',
        userRecordId: 'manager-record',
        cutoffDate: '2026-11-01T00:00:00Z'
      })
    ).rejects.toThrow('Shortlink service unavailable')
    const row = [...f.rows.values()][0]
    expect(row).toMatchObject({
      status: 'committed',
      reportedAt: null,
      intent: {
        cleanupEffects: {
          shortLinkIds: ['short-link'],
          muxVideoIds: ['video'],
          cloudflareImageIds: ['image']
        }
      }
    })
    expect(f.raw.journey.delete).toHaveBeenCalledOnce()
    vi.mocked(enqueueShortLinkDeletes).mockResolvedValue(undefined)
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    expect(await restarted.reconcile()).toBe(0)
    expect(f.raw.journey.delete).toHaveBeenCalledOnce()
    expect(enqueueShortLinkDeletes).toHaveBeenLastCalledWith(
      ['short-link'],
      true
    )
    expect(deleteUnusedMedia).toHaveBeenCalledWith(
      {
        muxVideoIds: new Set(['video']),
        cloudflareImageIds: new Set(['image'])
      },
      ['old-journey'],
      'manager'
    )
    expect(row.reportedAt).toBeInstanceOf(Date)
  })

  it('checks authenticated-only scopes before closing shared account deletion or transfer gates', async () => {
    for (const field of [
      'userDeleteJourneysConfirm',
      'journeyTransferFromAnonymous'
    ] as const) {
      const f = fixture()
      f.readActor.mockResolvedValue({
        ...actor,
        user: { ...actor.user, email: null }
      })
      await expect(
        f.coordinator.run(
          field,
          { userId: 'manager', journeyId: 'journey' },
          context,
          f.writes
        )
      ).rejects.toThrow('not authorized')
      expect(f.rows.size).toBe(0)
      expect(f.requests).toEqual([])
      expect(f.writes).not.toHaveBeenCalled()
    }
  })

  it('mirrors the global template management check before closing the global team gate', async () => {
    const f = fixture()
    f.raw.journey.findMany.mockResolvedValue([
      {
        id: 'global-journey',
        teamId: 'jfp-team',
        template: false,
        userJourneys: [{ userId: 'manager', role: 'editor' }],
        team: { id: 'jfp-team', userTeams: [] }
      }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    await expect(
      f.coordinator.run(
        'journeyTemplate',
        { id: 'global-journey', input: { template: true } },
        context,
        f.writes
      )
    ).rejects.toThrow('not authorized')
    expect(f.rows.size).toBe(0)
    expect(f.requests).toEqual([])
    expect(f.writes).not.toHaveBeenCalled()
  })

  it('rejects a stale retry before closing gates when the first delete commits during its advisory-lock wait', async () => {
    const f = fixture()
    let announceSecondLock!: () => void
    const secondLock = new Promise<void>((resolve) => {
      announceSecondLock = resolve
    })
    let locks = 0
    f.raw.$executeRaw.mockImplementation((async () => {
      if (locks++ === 0) return 0
      announceSecondLock()
      await first
      return 0
    }) as unknown as typeof f.raw.$executeRaw)
    const first = f.coordinator.run(
      'userTeamDelete',
      { id: 'membership' },
      context,
      async () => {
        await secondLock
        f.raw.userTeam.findUnique.mockResolvedValue(null)
        return f.writes()
      }
    )
    const second = f.coordinator.run(
      'userTeamDelete',
      { id: 'membership' },
      context,
      f.writes
    )
    await Promise.all([first, expect(second).rejects.toThrow('not authorized')])
    expect(f.rows.size).toBe(1)
    expect(f.raw.mcpPermissionExecution.create).toHaveBeenCalledOnce()
    expect(f.requests.map(({ action }) => action)).toEqual([
      'begin',
      'complete'
    ])
    expect([...f.rows.values()][0]).toMatchObject({ status: 'committed' })
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it('permits worker continuation only for its committed journey cleanup and current Firebase identity', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(false)
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    await f.coordinator.runAnonymousCleanup({
      kind: 'journey',
      id: 'old-journey',
      userId: 'manager',
      userRecordId: 'manager-record',
      cutoffDate: '2026-11-01T00:00:00Z'
    })
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(true)
    f.readActor.mockResolvedValue({
      ...actor,
      createdAt: 'recreated',
      user: { ...actor.user, email: null }
    })
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(false)
    f.readActor.mockResolvedValue(actor)
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(false)
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    const row = [...f.rows.values()][0]
    row.intent = { field: 'userTeamUpdate', args: { id: 'membership' } }
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(false)
  })

  it('reuses the original pending worker payload when a later scheduled run has a newer cutoff', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    f.setPending()
    const args = {
      kind: 'journey' as const,
      id: 'old-journey',
      userId: 'manager',
      userRecordId: 'manager-record',
      cutoffDate: '2026-11-01T00:00:00Z'
    }
    await expect(f.coordinator.runAnonymousCleanup(args)).rejects.toThrow(
      'pending accepted work'
    )
    const original = [...f.rows.values()][0]
    await expect(
      f.coordinator.runAnonymousCleanup({
        ...args,
        cutoffDate: '2026-11-02T00:00:00Z'
      })
    ).rejects.toMatchObject({
      extensions: { code: 'PERMISSION_CHANGE_PENDING', changeId: original.id }
    })
    expect(f.rows.size).toBe(1)
    expect(original.intent).toMatchObject({
      args: { cutoffDate: args.cutoffDate }
    })
    f.setReady()
    expect(await f.coordinator.reconcile()).toBe(0)
    expect(f.raw.journey.delete).toHaveBeenCalledWith({
      where: {
        id: 'old-journey',
        createdAt: { lt: new Date(args.cutoffDate) },
        userJourneys: { some: { userId: 'manager', role: 'owner' } }
      }
    })
  })

  it('recovers membership and empty-team cleanup atomically after a Pending boundary', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.userTeam.findMany.mockResolvedValue([
      { teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['userTeam']['findMany']>>)
    f.raw.journey.count.mockResolvedValue(0)
    f.raw.userTeam.deleteMany.mockResolvedValue({ count: 1 })
    f.raw.team.deleteMany.mockResolvedValue({ count: 1 })
    f.setPending()
    await expect(
      f.coordinator.runAnonymousCleanup({
        kind: 'memberships',
        id: 'manager',
        userId: 'manager',
        userRecordId: 'manager-record',
        cutoffDate: '2026-11-01T00:00:00Z'
      })
    ).rejects.toThrow('pending accepted work')
    expect(f.raw.userTeam.deleteMany).not.toHaveBeenCalled()
    expect(f.raw.team.deleteMany).not.toHaveBeenCalled()
    f.setReady()
    expect(await f.coordinator.reconcile()).toBe(0)
    expect(f.raw.userTeam.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'manager' }
    })
    expect(f.raw.team.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['old-team'] }, userTeams: { none: {} } }
    })
    expect(f.raw.team.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      f.raw.mcpPermissionExecution.update.mock.invocationCallOrder[0]
    )
    expect([...f.rows.values()][0].status).toBe('committed')
  })

  it('rejects a stale scheduled cleanup whose journey is already absent before closing gates', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    await expect(
      f.coordinator.runAnonymousCleanup({
        kind: 'journey',
        id: 'gone-journey',
        userId: 'manager',
        userRecordId: 'manager-record',
        cutoffDate: '2026-11-01T00:00:00Z'
      })
    ).rejects.toThrow('no longer exists')
    expect(f.rows.size).toBe(0)
    expect(f.requests).toEqual([])
    expect(f.raw.journey.delete).not.toHaveBeenCalled()
  })

  it('does not reuse a completed cleanup against a recreated SQL projection of the same Firebase identity', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    const args = {
      kind: 'journey' as const,
      id: 'old-journey',
      userId: 'manager',
      userRecordId: 'manager-record',
      cutoffDate: '2026-11-01T00:00:00Z'
    }
    await f.coordinator.runAnonymousCleanup(args)
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(true)
    vi.mocked(usersDb.user.findUnique).mockResolvedValue({
      id: 'recreated-projection',
      email: null
    } as Awaited<ReturnType<typeof usersDb.user.findUnique>>)
    expect(
      await f.coordinator.hasCleanupContinuation(
        'manager',
        'recreated-projection'
      )
    ).toBe(false)
    expect(
      await f.coordinator.hasCleanupContinuation('manager', 'manager-record')
    ).toBe(false)
    await expect(f.coordinator.runAnonymousCleanup(args)).rejects.toThrow(
      'projection changed'
    )
    expect(f.rows.size).toBe(1)
    expect(f.raw.journey.delete).toHaveBeenCalledOnce()
  })

  it('fences a pending cleanup when its SQL projection changes before owner execution', async () => {
    const f = fixture()
    f.readActor.mockResolvedValue({
      ...actor,
      user: { ...actor.user, email: null }
    })
    f.raw.journey.findMany.mockResolvedValue([
      { id: 'old-journey', teamId: 'old-team' }
    ] as unknown as Awaited<ReturnType<PrismaClient['journey']['findMany']>>)
    f.setPending()
    await expect(
      f.coordinator.runAnonymousCleanup({
        kind: 'journey',
        id: 'old-journey',
        userId: 'manager',
        userRecordId: 'manager-record',
        cutoffDate: '2026-11-01T00:00:00Z'
      })
    ).rejects.toThrow('pending accepted work')
    vi.mocked(usersDb.user.findUnique).mockResolvedValue({
      id: 'recreated-projection',
      email: null
    } as Awaited<ReturnType<typeof usersDb.user.findUnique>>)
    f.setReady()
    expect(await f.coordinator.reconcile()).toBe(1)
    expect([...f.rows.values()][0].status).toBe('failed')
    expect(f.raw.journey.delete).not.toHaveBeenCalled()
  })
})

describe('durable human AI editing requests', () => {
  afterEach(() => vi.unstubAllGlobals())

  function aiFixture() {
    const f = fixture()
    const journey = journeyWithAcl({
      aiEditingEnabled: true,
      userJourneys: [{ userId: 'manager', role: 'editor' }] as ReturnType<
        typeof journeyWithAcl
      >['userJourneys']
    })
    f.raw.journey.findMany.mockResolvedValue([journey])
    f.raw.journey.findUnique.mockResolvedValue(journey)
    let revision = 4n
    f.raw.journeyRevision.findUnique.mockImplementation((() =>
      prismaResult({
        journeyId: journey.id,
        revision,
        lastTransactionId: null
      })) as unknown as typeof f.raw.journeyRevision.findUnique)
    f.raw.journey.update.mockImplementation((({
      data
    }: Prisma.JourneyUpdateArgs) => {
      journey.aiEditingEnabled = data.aiEditingEnabled as boolean
      journey.aiEditingGeneration++
      revision++
      return prismaResult(journey)
    }) as unknown as typeof f.raw.journey.update)
    const args = {
      id: journey.id,
      enabled: false,
      expectedRevision: '4',
      expectedGeneration: '0',
      requestId: 'c9c44309-6671-4a76-a962-e2e8be89ca01'
    }
    const operation = (current: AuthenticatedContext) =>
      f.aiEditingWrites(null, args, current)
    return { ...f, journey, args, operation }
  }

  it('persists one intent, stays pending before owner writes, then recovers through the real resolver after restart', async () => {
    const f = aiFixture()
    f.setPending()
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).rejects.toMatchObject({
      extensions: {
        code: 'PERMISSION_CHANGE_PENDING',
        changeId: f.args.requestId
      }
    })
    expect(f.journey.aiEditingEnabled).toBe(true)
    expect(f.aiEditingWrites).not.toHaveBeenCalled()
    expect(f.rows.get(f.args.requestId)?.status).toBe('prepared')
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    f.schemaFor(restarted)
    f.setReady()
    expect(await restarted.reconcile()).toBe(0)
    expect(f.journey.aiEditingEnabled).toBe(false)
    expect(f.journey.aiEditingGeneration).toBe(1n)
    expect(f.rows.get(f.args.requestId)?.reportedAt).toBeInstanceOf(Date)
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).resolves.toMatchObject({ status: 'OFF', generation: '1' })
    expect(f.aiEditingWrites).toHaveBeenCalledTimes(1)
    expect(f.rows.size).toBe(1)
  })

  it('reconciles a lost completion response without repeating the setting change', async () => {
    const f = aiFixture()
    f.failReports()
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).rejects.toThrow('Report unavailable')
    expect(f.rows.get(f.args.requestId)?.status).toBe('committed')
    expect(f.rows.get(f.args.requestId)?.reportedAt).toBeNull()
    f.restoreReports()
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).resolves.toMatchObject({ status: 'OFF', generation: '1' })
    expect(f.aiEditingWrites).toHaveBeenCalledTimes(1)
  })

  it('returns the durable result when another executor commits while the caller waits for its lock', async () => {
    const f = aiFixture()
    const result = {
      journeyId: f.journey.id,
      enabled: false,
      generation: '1',
      revision: '5',
      status: 'OFF',
      changeId: f.args.requestId
    }
    f.raw.$queryRaw.mockImplementationOnce(() => {
      const row = f.rows.get(f.args.requestId)!
      row.status = 'committed'
      row.intent = {
        ...(row.intent as Prisma.JsonObject),
        aiEditingResult: result
      }
      return prismaResult([])
    })
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).resolves.toEqual(result)
    expect(f.aiEditingWrites).not.toHaveBeenCalled()
    expect(f.rows.get(f.args.requestId)?.reportedAt).toBeInstanceOf(Date)
  })

  it('settles conflicting enable/re-enable requests without overwriting the later accepted state', async () => {
    const f = aiFixture()
    await f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    const newer = {
      ...f.args,
      enabled: true,
      expectedRevision: '5',
      expectedGeneration: '1',
      requestId: '2391d7ce-b140-4bcd-b157-c4944477f129'
    }
    await f.coordinator.run('journeyAiEditingSet', newer, context, (current) =>
      f.aiEditingWrites(null, newer, current)
    )
    const stale = {
      ...f.args,
      requestId: 'c887866c-e137-4386-9b57-7785a2888a9f'
    }
    await expect(
      f.coordinator.run('journeyAiEditingSet', stale, context, (current) =>
        f.aiEditingWrites(null, stale, current)
      )
    ).resolves.toMatchObject({
      status: 'CONFLICT',
      enabled: true,
      generation: '2'
    })
    expect(f.journey.aiEditingEnabled).toBe(true)
    expect(f.raw.journey.update).toHaveBeenCalledTimes(2)
    expect([...f.rows.values()].every((row) => row.reportedAt != null)).toBe(
      true
    )
  })

  it('fences a queued disable when a later editor reaffirms On before its recovery', async () => {
    const f = aiFixture()
    vi.mocked(fetch).mockRejectedValueOnce(new Error('begin response lost'))
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).rejects.toThrow('begin response lost')
    expect(f.rows.get(f.args.requestId)?.status).toBe('prepared')
    const newer = {
      ...f.args,
      enabled: true,
      requestId: '2391d7ce-b140-4bcd-b157-c4944477f129'
    }
    await expect(
      f.coordinator.run('journeyAiEditingSet', newer, context, (current) =>
        f.aiEditingWrites(null, newer, current)
      )
    ).resolves.toMatchObject({ status: 'ON', generation: '1' })
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    f.schemaFor(restarted)
    expect(await restarted.reconcile()).toBe(0)
    expect(f.journey.aiEditingEnabled).toBe(true)
    expect(f.journey.aiEditingGeneration).toBe(1n)
    expect(f.raw.journey.update).toHaveBeenCalledOnce()
    expect(
      (f.rows.get(f.args.requestId)?.intent as Prisma.JsonObject)
        .aiEditingResult
    ).toMatchObject({ status: 'CONFLICT' })
  })

  it('rechecks destination rights when a pending toggle resumes after a permission change', async () => {
    const f = aiFixture()
    f.setPending()
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).rejects.toMatchObject({
      extensions: { code: 'PERMISSION_CHANGE_PENDING' }
    })
    f.journey.userJourneys = []
    f.journey.team.userTeams = []
    f.setReady()
    const restarted = createJourneyPermissionCoordinator(
      config,
      f.db,
      undefined,
      f.readActor
    )
    f.schemaFor(restarted)
    expect(await restarted.reconcile()).toBe(1)
    expect(f.journey.aiEditingEnabled).toBe(true)
    expect(f.aiEditingWrites).not.toHaveBeenCalled()
    expect(f.rows.get(f.args.requestId)?.status).toBe('failed')
    expect(f.rows.get(f.args.requestId)?.reportedAt).toBeNull()
    expect(f.requests.at(-1)).toMatchObject({
      action: 'complete',
      body: { outcome: 'cancelled' }
    })
  })

  it('denies changed request payloads and a user who lost access before a retry', async () => {
    const f = aiFixture()
    await f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    await expect(
      f.coordinator.run(
        'journeyAiEditingSet',
        { ...f.args, enabled: true },
        context,
        f.operation
      )
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } })
    f.journey.userJourneys = []
    f.journey.team.userTeams = []
    await expect(
      f.coordinator.run('journeyAiEditingSet', f.args, context, f.operation)
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } })
    expect(f.aiEditingWrites).toHaveBeenCalledTimes(1)
  })
})

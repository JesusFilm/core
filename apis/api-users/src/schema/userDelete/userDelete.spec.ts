import { MockedFunction, vi } from 'vitest'

import { graphql } from '@core/shared/gql'
import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { user } from '../user/user.mock'

const { mockAuth } = vi.hoisted(() => ({
  mockAuth: {
    getUser: vi.fn(),
    getUserByEmail: vi.fn(),
    deleteUser: vi.fn(),
    verifyIdToken: vi.fn()
  }
}))

vi.mock('@core/yoga/firebaseClient', () => ({
  __esModule: true,
  auth: mockAuth,
  getUserFromPayload: vi.fn(),
  impersonateUser: vi.fn()
}))

const getUserFromPayloadMock = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

const USER_DELETE_CHECK = graphql(`
  mutation UserDeleteCheck($idType: UserDeleteIdType!, $id: String!) {
    userDeleteCheck(idType: $idType, id: $id) {
      userId
      userEmail
    }
  }
`)

const USER_DELETE_CONFIRM = graphql(`
  subscription UserDeleteConfirm($idType: UserDeleteIdType!, $id: String!) {
    userDeleteConfirm(
      idType: $idType
      id: $id
      deletedJourneyIds: []
      deletedTeamIds: []
      deletedUserJourneyIds: []
      deletedUserTeamIds: []
    ) {
      log {
        message
      }
      done
      success
    }
  }
`)

const caller = {
  ...user,
  id: 'callerDbId',
  userId: 'callerUid',
  email: 'caller@example.com',
  superAdmin: false
}
const target = {
  ...user,
  id: 'targetDbId',
  userId: 'targetUid',
  email: 'target@example.com',
  superAdmin: false
}

interface UserDeleteConfirmProgress {
  log: { message: string }
  done: boolean
  success: boolean | null
}

describe('userDelete', () => {
  const authClient = getClient({ headers: { authorization: '1234' } })

  function mockUserRows(rows: Array<typeof user>): void {
    prismaMock.user.findUnique.mockImplementation(
      (({
        where
      }: {
        where: { id?: string; userId?: string; email?: string }
      }) =>
        rows.find(
          (row) =>
            row.id === where.id ||
            row.userId === where.userId ||
            row.email === where.email
        ) ?? null) as never
    )
  }

  async function confirmDelete(
    email: string
  ): Promise<UserDeleteConfirmProgress> {
    const events = (await authClient({
      document: USER_DELETE_CONFIRM,
      variables: { idType: 'email', id: email }
    })) as unknown as AsyncIterable<{
      data: { userDeleteConfirm: UserDeleteConfirmProgress }
    }>
    const progress: UserDeleteConfirmProgress[] = []
    for await (const event of events)
      progress.push(event.data.userDeleteConfirm)
    return progress[progress.length - 1]
  }

  beforeEach(() => {
    vi.resetAllMocks()
    getUserFromPayloadMock.mockReturnValue({
      id: caller.userId,
      firstName: 'Caller',
      lastName: 'User',
      email: caller.email,
      emailVerified: true,
      imageUrl: null
    })
    mockAuth.getUser.mockImplementation((uid: string) => ({
      uid,
      email: `${uid}@example.com`,
      disabled: false,
      providerData: []
    }))
    prismaMock.userDeleteAuditLog.create.mockResolvedValue({
      id: 'auditLogId'
    } as never)
  })

  describe('userDeleteCheck', () => {
    it('should forbid a caller who is not a superAdmin from checking another user', async () => {
      mockUserRows([caller, target])

      const result = await authClient({
        document: USER_DELETE_CHECK,
        variables: { idType: 'email', id: target.email }
      })

      expect(result).toMatchObject({
        data: null,
        errors: [{ extensions: { code: 'FORBIDDEN' } }]
      })
    })

    it('should forbid a caller who is not a superAdmin from checking another Firebase-only account', async () => {
      mockUserRows([caller])
      mockAuth.getUserByEmail.mockResolvedValue({
        uid: target.userId,
        email: target.email,
        disabled: false,
        providerData: []
      })

      const result = await authClient({
        document: USER_DELETE_CHECK,
        variables: { idType: 'email', id: target.email }
      })

      expect(result).toMatchObject({
        data: null,
        errors: [{ extensions: { code: 'FORBIDDEN' } }]
      })
    })

    it('should let a caller check themselves', async () => {
      mockUserRows([caller, target])

      const result = await authClient({
        document: USER_DELETE_CHECK,
        variables: { idType: 'email', id: caller.email }
      })

      expect(result).toEqual({
        data: {
          userDeleteCheck: { userId: caller.userId, userEmail: caller.email }
        }
      })
    })

    it('should let a superAdmin check another user', async () => {
      mockUserRows([{ ...caller, superAdmin: true }, target])

      const result = await authClient({
        document: USER_DELETE_CHECK,
        variables: { idType: 'email', id: target.email }
      })

      expect(result).toEqual({
        data: {
          userDeleteCheck: { userId: target.userId, userEmail: target.email }
        }
      })
    })
  })

  describe('userDeleteConfirm', () => {
    it('should forbid a caller who is not a superAdmin from deleting another user', async () => {
      mockUserRows([caller, target])

      const last = await confirmDelete(target.email)

      expect(last).toMatchObject({ done: true, success: false })
      expect(last.log.message).toContain('Forbidden')
      expect(prismaMock.userDeleteAuditLog.create).not.toHaveBeenCalled()
      expect(prismaMock.user.delete).not.toHaveBeenCalled()
      expect(mockAuth.deleteUser).not.toHaveBeenCalled()
    })

    it('should let a caller delete themselves', async () => {
      mockUserRows([caller, target])

      const last = await confirmDelete(caller.email)

      expect(last).toMatchObject({ done: true, success: true })
      expect(prismaMock.user.delete).toHaveBeenCalledWith({
        where: { id: caller.id }
      })
      expect(mockAuth.deleteUser).toHaveBeenCalledWith(caller.userId)
    })

    it('should let a superAdmin delete another user', async () => {
      mockUserRows([{ ...caller, superAdmin: true }, target])

      const last = await confirmDelete(target.email)

      expect(last).toMatchObject({ done: true, success: true })
      expect(prismaMock.user.delete).toHaveBeenCalledWith({
        where: { id: target.id }
      })
      expect(mockAuth.deleteUser).toHaveBeenCalledWith(target.userId)
    })
  })
})

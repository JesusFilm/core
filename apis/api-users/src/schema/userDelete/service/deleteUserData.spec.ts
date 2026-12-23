import { vi } from 'vitest'

import { prismaMock } from '../../../../test/prismaMock'

import { deleteFirebaseUser, deleteUserData } from './deleteUserData'

const mockDeleteUser = vi.fn()
const mockGetUserByEmail = vi.fn()

vi.mock('@core/yoga/firebaseClient', () => ({
  auth: {
    deleteUser: (...args: unknown[]) => mockDeleteUser(...args),
    getUserByEmail: (...args: unknown[]) => mockGetUserByEmail(...args)
  }
}))

const baseInput = {
  userDbId: 'db-1',
  firebaseUserId: 'fb-uid-1',
  firebaseUidOverride: null,
  userEmail: 'test@example.com',
  callerUserId: 'caller-1',
  callerEmail: 'admin@example.com',
  deletedJourneyIds: ['j1'],
  deletedTeamIds: ['t1'],
  deletedUserJourneyIds: ['uj1'],
  deletedUserTeamIds: ['ut1']
}

describe('deleteFirebaseUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should delete firebase user by UID', async () => {
    mockDeleteUser.mockResolvedValueOnce(undefined)

    const logs = await deleteFirebaseUser('fb-uid-1', null, 'test@example.com')

    expect(mockDeleteUser).toHaveBeenCalledWith('fb-uid-1')
    expect(logs.some((l) => l.message.includes('deleted'))).toBe(true)
  })

  it('should try override UID as well', async () => {
    mockDeleteUser.mockResolvedValueOnce(undefined)
    mockDeleteUser.mockResolvedValueOnce(undefined)

    const logs = await deleteFirebaseUser(
      'fb-uid-1',
      'override-uid',
      'test@example.com'
    )

    expect(mockDeleteUser).toHaveBeenCalledWith('fb-uid-1')
    expect(mockDeleteUser).toHaveBeenCalledWith('override-uid')
    expect(logs.filter((l) => l.message.includes('deleted')).length).toBe(2)
  })

  it('should fall back to email when UID not found', async () => {
    mockDeleteUser
      .mockRejectedValueOnce({ code: 'auth/user-not-found' })
      .mockResolvedValueOnce(undefined)
    mockGetUserByEmail.mockResolvedValueOnce({ uid: 'email-uid' })

    const logs = await deleteFirebaseUser('fb-uid-1', null, 'test@example.com')

    expect(mockGetUserByEmail).toHaveBeenCalledWith('test@example.com')
    expect(mockDeleteUser).toHaveBeenCalledWith('email-uid')
  })

  it('should return error log on hard firebase failure', async () => {
    mockDeleteUser.mockRejectedValueOnce(new Error('Firebase internal error'))

    const logs = await deleteFirebaseUser('fb-uid-1', null, null)

    expect(logs.some((l) => l.level === 'error')).toBe(true)
  })
})

describe('deleteUserData', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should successfully delete user data', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockResolvedValueOnce({} as any)
    mockDeleteUser.mockResolvedValueOnce(undefined)
    prismaMock.userDeleteAuditLog.update.mockResolvedValueOnce({} as any)

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(true)
    expect(prismaMock.user.delete).toHaveBeenCalledWith({
      where: { id: 'db-1' }
    })
    expect(prismaMock.userDeleteAuditLog.update).toHaveBeenCalledWith({
      where: { id: 'audit-1' },
      data: { success: true, completedAt: expect.any(Date) }
    })
  })

  it('should store firebase UID in audit log', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockResolvedValueOnce({} as any)
    mockDeleteUser.mockResolvedValueOnce(undefined)
    prismaMock.userDeleteAuditLog.update.mockResolvedValueOnce({} as any)

    await deleteUserData(baseInput)

    expect(prismaMock.userDeleteAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deletedUserFirebaseUid: 'fb-uid-1'
        })
      })
    )
  })

  it('should delete DB record first, then Firebase', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockResolvedValueOnce({} as any)
    mockDeleteUser.mockResolvedValueOnce(undefined)
    prismaMock.userDeleteAuditLog.update.mockResolvedValueOnce({} as any)

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(true)
    const dbDeleteOrder = prismaMock.user.delete.mock.invocationCallOrder[0]
    const firebaseDeleteOrder = mockDeleteUser.mock.invocationCallOrder[0]
    expect(dbDeleteOrder).toBeLessThan(firebaseDeleteOrder)
  })

  it('should fail if firebase deletion has hard error after DB delete, leaving retry path open', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockResolvedValueOnce({} as any)
    mockDeleteUser.mockRejectedValueOnce(new Error('Firebase error'))
    prismaMock.userDeleteAuditLog.update.mockResolvedValueOnce({} as any)

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(false)
    expect(prismaMock.user.delete).toHaveBeenCalled()
  })

  it('should fail if user record deletion fails', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockRejectedValueOnce(new Error('DB error'))
    prismaMock.userDeleteAuditLog.update.mockResolvedValueOnce({} as any)

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(false)
    expect(mockDeleteUser).not.toHaveBeenCalled()
    expect(prismaMock.userDeleteAuditLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          errorMessage: expect.stringContaining('DB error')
        })
      })
    )
  })

  it('should report the deletion error even when the audit log cannot record it', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockRejectedValueOnce(new Error('DB error'))
    prismaMock.userDeleteAuditLog.update.mockRejectedValueOnce(
      new Error('Audit error')
    )

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(false)
    expect(result.logs.at(-1)?.message).toContain(
      'Failed to delete user record'
    )
  })

  it('should succeed when only the closing audit log update fails', async () => {
    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-1'
    } as any)
    prismaMock.user.delete.mockResolvedValueOnce({} as any)
    mockDeleteUser.mockResolvedValueOnce(undefined)
    prismaMock.userDeleteAuditLog.update.mockRejectedValueOnce(
      new Error('Audit error')
    )

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(true)
  })

  it('should fail if audit log creation fails', async () => {
    prismaMock.userDeleteAuditLog.create.mockRejectedValueOnce(
      new Error('Audit error')
    )

    const result = await deleteUserData(baseInput)

    expect(result.success).toBe(false)
    expect(prismaMock.user.delete).not.toHaveBeenCalled()
  })

  it('should persist audit log when caller is the deleted user (self-deletion)', async () => {
    const selfDeleteInput = {
      ...baseInput,
      callerUserId: baseInput.userDbId,
      callerEmail: baseInput.userEmail
    }

    prismaMock.userDeleteAuditLog.create.mockResolvedValueOnce({
      id: 'audit-self'
    } as any)
    prismaMock.user.delete.mockResolvedValueOnce({} as any)
    mockDeleteUser.mockResolvedValueOnce(undefined)
    prismaMock.userDeleteAuditLog.update.mockResolvedValueOnce({} as any)

    const result = await deleteUserData(selfDeleteInput)

    expect(result.success).toBe(true)

    const auditCreateOrder =
      prismaMock.userDeleteAuditLog.create.mock.invocationCallOrder[0]
    const userDeleteOrder = prismaMock.user.delete.mock.invocationCallOrder[0]
    expect(auditCreateOrder).toBeLessThan(userDeleteOrder)

    expect(prismaMock.userDeleteAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          callerUserId: baseInput.userDbId,
          callerEmail: baseInput.userEmail,
          deletedUserId: baseInput.userDbId
        })
      })
    )

    expect(prismaMock.userDeleteAuditLog.update).toHaveBeenCalledWith({
      where: { id: 'audit-self' },
      data: { success: true, completedAt: expect.any(Date) }
    })
  })
})

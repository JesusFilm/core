import { prisma } from '@core/prisma/users/client'

import { deleteFirebaseUser } from './deleteUserData'
import { LogEntry, createLog } from './types'

interface DeleteFirebaseOnlyAccountInput {
  targetFirebaseUid: string
  targetEmail: string | null
  callerDbId: string
  callerEmail: string | null
  callerFirebaseUid: string
  callerIsSuperAdmin: boolean
}

export interface DeleteFirebaseOnlyAccountResult {
  success: boolean
  logs: LogEntry[]
}

/**
 * Delete a Firebase-only account (one that has no corresponding DB user record).
 *
 * Includes its own self-delete guard so it can be called and tested independently
 * of the parent subscription handler.
 */
export async function deleteFirebaseOnlyAccount(
  input: DeleteFirebaseOnlyAccountInput
): Promise<DeleteFirebaseOnlyAccountResult> {
  const logs: LogEntry[] = []

  if (
    !input.callerIsSuperAdmin &&
    input.targetFirebaseUid !== input.callerFirebaseUid
  ) {
    logs.push(
      createLog('❌ Forbidden: you can only delete your own account', 'error')
    )
    return { success: false, logs }
  }

  let auditLog: { id: string } | null
  try {
    auditLog = await prisma.userDeleteAuditLog.create({
      data: {
        deletedUserId: input.targetFirebaseUid,
        deletedUserFirebaseUid: input.targetFirebaseUid,
        callerUserId: input.callerDbId,
        callerEmail: input.callerEmail,
        deletedJourneyIds: [],
        deletedTeamIds: [],
        deletedUserJourneyIds: [],
        deletedUserTeamIds: [],
        success: false
      } as any
    })
    logs.push(createLog('📝 Audit log created'))
  } catch (auditError) {
    console.error(
      'Failed to create audit log for firebase-only deletion:',
      auditError
    )
    logs.push(
      createLog('❌ Failed to create audit log. Aborting deletion.', 'error')
    )
    return { success: false, logs }
  }

  logs.push(createLog('🔥 Deleting Firebase-only account...'))

  const fbLogs = await deleteFirebaseUser(
    input.targetFirebaseUid,
    null,
    input.targetEmail
  )
  logs.push(...fbLogs)

  const hasError = fbLogs.some((log) => log.level === 'error')

  try {
    await prisma.userDeleteAuditLog.update({
      where: { id: auditLog.id },
      data: {
        success: !hasError,
        ...(hasError
          ? { errorMessage: 'Firebase deletion failed' }
          : { completedAt: new Date() })
      }
    })
  } catch (error) {
    console.warn('Best-effort operation failed:', error)
  }

  logs.push(
    createLog(
      hasError
        ? '❌ Firebase deletion failed'
        : '✅ Firebase-only account deleted successfully',
      hasError ? 'error' : 'info'
    )
  )

  return { success: !hasError, logs }
}

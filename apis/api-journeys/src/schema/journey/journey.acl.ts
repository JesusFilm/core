import {
  JourneyStatus,
  Prisma,
  UserJourneyRole,
  UserTeamRole
} from '@core/prisma/journeys/client'
import { User as BaseUser } from '@core/yoga/firebaseClient'

import { Action } from '../../lib/auth/ability'
import type { Context } from '../authScopes'

export { Action } from '../../lib/auth/ability'

// Extend the User type to include roles
interface User extends BaseUser {
  roles?: string[]
}

export type Journey = Prisma.JourneyGetPayload<{
  include: {
    userJourneys: true
    team: {
      include: { userTeams: true }
    }
  }
}>

export const INCLUDE_JOURNEY_ACL: Prisma.BlockInclude = {
  journey: {
    include: {
      team: { include: { userTeams: true } },
      userJourneys: true
    }
  }
}

export function journeyReadAccessWhere(
  userId: string,
  user: { roles?: string[] }
): Prisma.JourneyWhereInput {
  const isPublisher = user.roles?.includes('publisher') === true
  return {
    OR: [
      {
        team: {
          userTeams: { some: { userId, role: UserTeamRole.manager } }
        }
      },
      {
        team: {
          userTeams: { some: { userId, role: UserTeamRole.member } }
        }
      },
      { userJourneys: { some: { userId, role: UserJourneyRole.owner } } },
      { userJourneys: { some: { userId, role: UserJourneyRole.editor } } },
      { template: true, status: JourneyStatus.published },
      ...(isPublisher ? [{ template: true }] : [])
    ]
  }
}

/**
 * Journeys a caller may see when they are reached through something else, such
 * as a QR code or a journey collection: published ones, plus any the caller
 * can open in the admin.
 */
export function visibleJourneyWhere(
  context: Context
): Prisma.JourneyWhereInput {
  const published = { status: JourneyStatus.published }
  if (context.type !== 'authenticated') return published
  return {
    OR: [
      published,
      journeyReadAccessWhere(context.user.id, { roles: context.currentRoles })
    ]
  }
}

export function journeyAcl(
  action: Action,
  journey: Partial<Journey>,
  user: User
): boolean {
  // Allow reading published templates
  if (
    action === Action.Read &&
    journey.template === true &&
    journey.status === JourneyStatus.published
  ) {
    return true
  }

  // Special publisher role permissions
  if (user.roles?.includes('publisher') === true) {
    // Publishers can create journeys for jfp-team
    if (action === Action.Create && journey.teamId === 'jfp-team') {
      return true
    }

    // Publishers can update any template
    if (action === Action.Update && journey.template === true) return true

    // Publishers can manage templates
    if (action === Action.Manage && journey.template === true) {
      return true
    }

    // Publishers can convert journey to template if they're owner/editor
    if (action === Action.Manage && 'template' in journey) {
      const userJourney = journey?.userJourneys?.find(
        (userJourney) => userJourney.userId === user.id
      )
      if (
        userJourney?.role === UserJourneyRole.owner ||
        userJourney?.role === UserJourneyRole.editor
      ) {
        return true
      }

      // Or if they're team manager/member
      const userTeam = journey?.team?.userTeams.find(
        (userTeam) => userTeam.userId === user.id
      )
      if (
        userTeam?.role === UserTeamRole.manager ||
        userTeam?.role === UserTeamRole.member
      ) {
        return true
      }
    }
  }

  switch (action) {
    case Action.Create:
      return create(journey, user)
    case Action.Read:
      return read(journey, user)
    case Action.Update:
      return update(journey, user)
    case Action.Delete:
      return manage(journey, user)
    case Action.Manage:
      return manage(journey, user)
    case Action.Export:
      // extract is used instead of export because it is a reserved word
      return extract(journey, user)
    default:
      return false
  }
}

// team managers and journey owners can manage any journey;
// team members and journey editors can also manage local templates
function manage(journey: Partial<Journey>, user: User): boolean {
  const userJourney = journey?.userJourneys?.find(
    (userJourney) => userJourney.userId === user.id
  )

  const userTeam = journey?.team?.userTeams.find(
    (userTeam) => userTeam.userId === user.id
  )

  const isUserRoleOwner = userJourney?.role === UserJourneyRole.owner
  const isTeamManager = userTeam?.role === UserTeamRole.manager

  if (isUserRoleOwner || isTeamManager) return true

  const isLocalTemplate =
    journey.template === true && journey.teamId !== 'jfp-team'
  if (isLocalTemplate) {
    const isTeamMember = userTeam?.role === UserTeamRole.member
    const isJourneyEditor = userJourney?.role === UserJourneyRole.editor
    if (isTeamMember || isJourneyEditor) return true
  }

  return false
}

// team managers and team members can create a journey
function create(journey: Partial<Journey>, user: User): boolean {
  const userTeam = journey?.team?.userTeams.find(
    (userTeam) => userTeam.userId === user.id
  )

  const isTeamManager = userTeam?.role === UserTeamRole.manager
  const isTeamMember = userTeam?.role === UserTeamRole.member

  return isTeamManager || isTeamMember
}

// team managers/members and journeys owners/editors can read the journey
function read(journey: Partial<Journey>, user: User): boolean {
  const userJourney = journey?.userJourneys?.find(
    (userJourney) => userJourney.userId === user.id
  )

  const userTeam = journey?.team?.userTeams.find(
    (userTeam) => userTeam.userId === user.id
  )
  const hasJourneyReadAccess =
    userJourney?.role === UserJourneyRole.owner ||
    userJourney?.role === UserJourneyRole.editor
  const hasTeamReadAccess =
    userTeam?.role === UserTeamRole.manager ||
    userTeam?.role === UserTeamRole.member
  return hasJourneyReadAccess || hasTeamReadAccess
}

// team managers/members and journeys owners/editors can update the journey
function update(journey: Partial<Journey>, user: User): boolean {
  const userJourney = journey?.userJourneys?.find(
    (userJourney) => userJourney.userId === user.id
  )
  const userTeam = journey?.team?.userTeams.find(
    (userTeam) => userTeam.userId === user.id
  )
  const hasJourneyUpdateAccess =
    userJourney?.role === UserJourneyRole.owner ||
    userJourney?.role === UserJourneyRole.editor
  const hasTeamUpdateAccess =
    userTeam?.role === UserTeamRole.manager ||
    userTeam?.role === UserTeamRole.member
  return hasJourneyUpdateAccess || hasTeamUpdateAccess
}

// team managers/members and journeys owners can extract the journey
function extract(journey: Partial<Journey>, user: User): boolean {
  const userJourney = journey?.userJourneys?.find(
    (userJourney) => userJourney.userId === user.id
  )
  const userTeam = journey?.team?.userTeams.find(
    (userTeam) => userTeam.userId === user.id
  )
  const hasJourneyUpdateAccess = userJourney?.role === UserJourneyRole.owner
  const hasTeamUpdateAccess =
    userTeam?.role === UserTeamRole.manager ||
    userTeam?.role === UserTeamRole.member
  return hasJourneyUpdateAccess || hasTeamUpdateAccess
}

// field-level 'template' permission — mirrors the CASL
// cannot(Manage, 'Journey', 'template') + conditional can() overrides
export function canManageTemplateField(
  journey: Partial<Journey>,
  user: User
): boolean {
  const userJourney = journey?.userJourneys?.find((uj) => uj.userId === user.id)
  const userTeam = journey?.team?.userTeams.find((ut) => ut.userId === user.id)

  const hasJourneyRole =
    userJourney?.role === UserJourneyRole.owner ||
    userJourney?.role === UserJourneyRole.editor
  const hasTeamRole =
    userTeam?.role === UserTeamRole.manager ||
    userTeam?.role === UserTeamRole.member

  const isLocalTemplate =
    journey.template === true && journey.teamId !== 'jfp-team'

  if (isLocalTemplate && (hasJourneyRole || hasTeamRole)) return true

  if (user.roles?.includes('publisher') !== true) return false

  // Publishers manage global (jfp-team) templates without needing a
  // team/journey role (QA-563). Deliberately narrower than the legacy CASL,
  // which — via rule ordering, can(Manage, 'Journey', { template: true })
  // declared after cannot(Manage, 'Journey', 'template') — accidentally
  // unlocked every team's templates; publishers only govern the global
  // template library, so other teams' local templates stay membership-only.
  if (journey.template === true && journey.teamId === 'jfp-team') return true

  // Converting their own journey to a template still requires a role on it.
  return hasJourneyRole || hasTeamRole
}

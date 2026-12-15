import { prisma } from '@core/prisma/journeys/client'

import {
  type AdminJourneyUpdate,
  readAdminJourneyUpdate,
  subscribeAdminJourneyUpdates
} from '../../lib/adminJourneyUpdates'
import { activityAuthorityEnvironment } from '../../lib/mcpActivity'
import { builder } from '../builder'

const AdminJourneyUpdateRef = builder
  .objectRef<AdminJourneyUpdate>('AdminJourneyUpdate')
  .implement({
    fields: (t) => ({
      revision: t.exposeString('revision', { nullable: false }),
      currentRevision: t.exposeString('currentRevision', { nullable: false }),
      focusStepId: t.exposeID('focusStepId', { nullable: true }),
      agentActive: t.exposeBoolean('agentActive', { nullable: false })
    })
  })

builder.queryField('adminJourneyUpdate', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: AdminJourneyUpdateRef,
    nullable: false,
    args: { journeyId: t.arg.id({ required: true }) },
    resolve: (_root, { journeyId }, context) =>
      readAdminJourneyUpdate(
        prisma,
        journeyId,
        context.user.id,
        activityAuthorityEnvironment()
      )
  })
)

builder.subscriptionField('adminJourneyUpdate', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: AdminJourneyUpdateRef,
    nullable: false,
    args: { journeyId: t.arg.id({ required: true }) },
    subscribe: (_root, { journeyId }, context) =>
      subscribeAdminJourneyUpdates(
        prisma,
        journeyId,
        context.user.id,
        activityAuthorityEnvironment()
      ),
    resolve: (notice) => notice
  })
)

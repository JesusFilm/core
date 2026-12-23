import { builder } from '../../builder'
import { UserRef } from '../../user'
import { IntegrationRef } from '../integration'
import { INTEGRATION_DETAILS_ACCESS } from '../integrationDetailsAccess'

export const IntegrationGoogleRef = builder.prismaObject('Integration', {
  interfaces: [IntegrationRef],
  include: { team: true },
  variant: 'IntegrationGoogle',
  shareable: true,
  fields: (t) => ({
    accountEmail: t.exposeString('accountEmail', {
      ...INTEGRATION_DETAILS_ACCESS,
      nullable: true
    }),
    userId: t.exposeID('userId', {
      ...INTEGRATION_DETAILS_ACCESS,
      nullable: true
    }),
    team: t.relation('team', { nullable: false }),
    user: t.field({
      ...INTEGRATION_DETAILS_ACCESS,
      type: UserRef,
      nullable: true,
      resolve: async (integration) => {
        if (integration.userId == null) return null
        return { id: integration.userId }
      }
    })
  })
})

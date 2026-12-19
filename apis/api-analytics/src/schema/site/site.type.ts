import { builder } from '../builder'

const SiteMembership = builder.prismaObject('team_memberships', {
  name: 'SiteMembership',
  fields: (t) => ({
    id: t.string({
      nullable: false,
      resolve: ({ id }) => {
        return id.toString()
      }
    }),
    role: t.exposeString('role', { nullable: false })
  })
})

builder.prismaObject('sites', {
  name: 'Site',
  fields: (t) => ({
    id: t.string({
      nullable: false,
      resolve: ({ id }) => {
        return id.toString()
      }
    }),
    domain: t.exposeString('domain', { nullable: false }),
    // The members of the site's team. Plausible v3 replaced per-site
    // memberships with teams and no longer reads or writes site_memberships.
    // Guests are left out: a guest's access is to particular sites only.
    memberships: t.field({
      type: [SiteMembership],
      nullable: false,
      // Selected through the team relation, so one site page loads in a
      // single query instead of one membership lookup per site.
      select: {
        teams: {
          select: {
            team_memberships: {
              where: { role: { not: 'guest' } },
              orderBy: { id: 'asc' }
            }
          }
        }
      },
      resolve: (site) => site.teams?.team_memberships ?? []
    }),
    sharedLinks: t.relation('shared_links', { nullable: false }),
    goals: t.relation('goals', { nullable: false })
  })
})

builder.prismaObject('shared_links', {
  name: 'SiteSharedLink',
  fields: (t) => ({
    id: t.string({
      nullable: false,
      resolve: ({ id }) => {
        return id.toString()
      }
    }),
    slug: t.exposeString('slug', { nullable: false })
  })
})

builder.prismaObject('goals', {
  name: 'SiteGoal',
  fields: (t) => ({
    id: t.string({
      nullable: false,
      resolve: ({ id }) => {
        return id.toString()
      }
    }),
    eventName: t.exposeString('event_name')
  })
})

import ShortUniqueId from 'short-unique-id'

import { Prisma, prisma } from '@core/prisma/analytics/client'

import { getSiteTeamId, ownedSitesWhere } from '../../lib/team'
import { builder } from '../builder'

const SiteCreateInput = builder.inputType('SiteCreateInput', {
  fields: (t) => ({
    domain: t.string({ required: true }),
    goals: t.stringList(),
    disableSharedLinks: t.boolean({ required: false }),
    allowedEventProps: t.stringList({
      description:
        'Custom properties the dashboard shows; Plausible hides any not listed. Called again for a site the caller owns, missing ones are added and none removed.'
    })
  })
})

builder.mutationType({
  fields: (t) => ({
    siteCreate: t.withAuth({ isAuthenticated: true }).prismaField({
      type: 'sites',
      nullable: false,
      errors: {
        types: [Error]
      },
      args: {
        input: t.arg({ type: SiteCreateInput, required: true })
      },
      resolve: async (query, _parent, { input }, context) => {
        try {
          const uid = new ShortUniqueId({ length: 21 })
          // Plausible v3 owns a site through its team, and a site without one
          // is invisible to it (the Stats API answers 401 for it).
          const teamId = await getSiteTeamId(context)
          return await prisma.sites.create({
            ...query,
            data: {
              domain: input.domain,
              timezone: 'Etc/UTC',
              allowed_event_props: input.allowedEventProps ?? undefined,
              inserted_at: new Date(),
              updated_at: new Date(),
              teams: { connect: { id: teamId } },
              shared_links:
                input.disableSharedLinks === true
                  ? undefined
                  : {
                      create: {
                        name: 'api-analytics',
                        inserted_at: new Date(),
                        updated_at: new Date(),
                        slug: uid.rnd()
                      }
                    },
              goals:
                input.goals != null
                  ? {
                      createMany: {
                        data: input.goals.map((eventName) => ({
                          event_name: eventName,
                          // Required since Plausible v2.1.2; its own goals
                          // default to the event name.
                          display_name: eventName,
                          inserted_at: new Date(),
                          updated_at: new Date()
                        }))
                      }
                    }
                  : undefined
            }
          })
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002' &&
            error.message.includes(
              'Unique constraint failed on the fields: (`domain`)'
            )
          ) {
            const site = await prisma.sites.findFirst({
              ...query,
              where: { domain: input.domain, ...ownedSitesWhere(context) }
            })
            if (site == null)
              throw new Error('domain already exists', { cause: error })

            // Plausible leaves the column NULL on a site that never set one.
            const allowedProps: string[] = site.allowed_event_props ?? []
            const missingProps = (input.allowedEventProps ?? []).filter(
              (prop) => !allowedProps.includes(prop)
            )
            if (missingProps.length === 0) return site

            return await prisma.sites.update({
              ...query,
              where: { id: site.id },
              data: {
                allowed_event_props: [...allowedProps, ...missingProps],
                updated_at: new Date()
              }
            })
          }

          throw error
        }
      }
    })
  })
})

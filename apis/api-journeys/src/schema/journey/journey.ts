import {
  UserJourneyRole,
  UserTeamRole,
  prisma
} from '@core/prisma/journeys/client'
import { journeySimpleSchema } from '@core/shared/ai/journeySimpleTypes'

import { canReadJourneyAiEditing } from '../../lib/journeyAiEditing'
import { Context } from '../authScopes'
import { Block } from '../block/block'
import { ThemeMode } from '../block/card/enums/themeMode'
import { ThemeName } from '../block/card/enums/themeName'
import { ImageBlock } from '../block/image'
import { StepBlock } from '../block/step'
import { builder } from '../builder'
import { Language } from '../language'
import { UserJourneyRef } from '../userJourney/userJourney'

import { JourneyMenuButtonIcon } from './enums'
import { Action, Journey, journeyAcl } from './journey.acl'
import {
  canReadJourney,
  isJourneyPublic,
  requireJourneyRead
} from './journeyReadAccess'
import { getSimpleJourney, updateSimpleJourney } from './simple'

const Tag = builder.externalRef('Tag', builder.selection<{ id: string }>('id'))

Tag.implement({
  externalFields: (t) => ({ id: t.id({ nullable: false }) }),
  fields: (t) => ({
    // No additional fields needed - this is just the external reference
  })
})

const customTrackingLabelReadOptions = {
  nullable: true,
  select: {
    userJourneys: true,
    team: { include: { userTeams: true } }
  },
  authScopes: (journey: Journey, _args: object, context: Context) => {
    if (context.type !== 'authenticated') return false
    if (journeyAcl(Action.Read, journey, context.user)) return true
    // Update-only callers may read labels on their successful mutation response.
    return { $granted: `journey:update-labels:${journey.id}` }
  }
} as const

export const JourneyRef = builder.prismaObject('Journey', {
  shareable: true,
  authScopes: (journey, context) =>
    isJourneyPublic(journey) || canReadJourney(journey.id, context),
  fields: (t) => ({
    id: t.exposeID('id', { shareable: true, nullable: false }),
    title: t.exposeString('title', {
      nullable: false,
      description: 'private title for creators'
    }),
    description: t.exposeString('description', {
      nullable: true
    }),
    slug: t.exposeString('slug', { shareable: true, nullable: false }),
    createdAt: t.expose('createdAt', {
      type: 'DateTime',
      nullable: false
    }),
    updatedAt: t.expose('updatedAt', {
      type: 'DateTime',
      nullable: false
    }),
    status: t.field({
      type: 'JourneyStatus',
      nullable: false,
      resolve: (journey) => journey.status
    }),
    languageId: t.exposeString('languageId', {
      nullable: false
    }),
    language: t.field({
      type: Language,
      nullable: false,
      resolve: (journey) => ({ id: journey.languageId ?? '529' })
    }),
    blocks: t.field({
      type: [Block],
      nullable: true,
      resolve: async (journey) => {
        const excludeIds: string[] = []
        if (journey.primaryImageBlockId != null)
          excludeIds.push(journey.primaryImageBlockId)
        if (journey.creatorImageBlockId != null)
          excludeIds.push(journey.creatorImageBlockId)
        if (journey.logoImageBlockId != null)
          excludeIds.push(journey.logoImageBlockId)

        const blocks = await prisma.block.findMany({
          where: {
            journeyId: journey.id,
            deletedAt: null,
            ...(excludeIds.length > 0
              ? { id: { notIn: excludeIds } }
              : undefined)
          },
          orderBy: { parentOrder: 'asc' },
          include: { action: true }
        })

        let filtered = blocks
        let prevLength: number
        do {
          prevLength = filtered.length
          const ids = new Set(filtered.map((b) => b.id))
          filtered = filtered.filter(
            (b) => b.parentBlockId == null || ids.has(b.parentBlockId)
          )
        } while (filtered.length !== prevLength)

        return filtered
      }
    }),
    chatButtons: t.relation('chatButtons', {
      nullable: false
    }),

    // Date/Timestamp Fields
    archivedAt: t.expose('archivedAt', {
      type: 'DateTime',
      nullable: true
    }),
    deletedAt: t.expose('deletedAt', {
      type: 'DateTime',
      nullable: true
    }),
    publishedAt: t.expose('publishedAt', {
      type: 'DateTime',
      nullable: true
    }),
    trashedAt: t.expose('trashedAt', {
      type: 'DateTime',
      nullable: true
    }),
    featuredAt: t.expose('featuredAt', {
      type: 'DateTime',
      nullable: true
    }),

    // Theme and Display Fields
    themeMode: t.field({
      type: ThemeMode,
      nullable: false,
      resolve: (journey) => journey.themeMode ?? 'light'
    }),
    themeName: t.field({
      type: ThemeName,
      nullable: false,
      resolve: (journey) => journey.themeName ?? 'base'
    }),
    seoTitle: t.exposeString('seoTitle', {
      nullable: true,
      description: 'title for seo and sharing'
    }),
    seoDescription: t.exposeString('seoDescription', {
      nullable: true
    }),
    template: t.exposeBoolean('template', {
      nullable: true
    }),

    aiEditingEnabled: t.boolean({
      nullable: true,
      description:
        'Saved Allow AI editing setting. Available only through authenticated Admin queries with Journey Update permission.',
      authScopes: { $granted: 'journey:admin' },
      unauthorizedResolver: () => null,
      select: {
        aiEditingEnabled: true,
        userJourneys: true,
        team: { include: { userTeams: true } }
      },
      resolve: (journey, _args, context) =>
        canReadJourneyAiEditing(journey, context)
          ? journey.aiEditingEnabled
          : null
    }),

    custom1Label: t.string({
      ...customTrackingLabelReadOptions,
      description:
        'Own template display label for custom1. Requires Journey Read permission or a successful Journey update response; never inherited from fromTemplateId.',
      resolve: (journey) =>
        journey.template === true ? journey.custom1Label : null
    }),
    custom2Label: t.string({
      ...customTrackingLabelReadOptions,
      description:
        'Own template display label for custom2. Requires Journey Read permission or a successful Journey update response; never inherited from fromTemplateId.',
      resolve: (journey) =>
        journey.template === true ? journey.custom2Label : null
    }),
    custom3Label: t.string({
      ...customTrackingLabelReadOptions,
      description:
        'Own template display label for custom3. Requires Journey Read permission or a successful Journey update response; never inherited from fromTemplateId.',
      resolve: (journey) =>
        journey.template === true ? journey.custom3Label : null
    }),

    // Image and Block References
    primaryImageBlock: t.relation('primaryImageBlock', {
      nullable: true,
      type: ImageBlock
    }),
    creatorImageBlock: t.relation('creatorImageBlock', {
      nullable: true,
      type: ImageBlock
    }),
    logoImageBlock: t.relation('logoImageBlock', {
      nullable: true,
      type: ImageBlock
    }),
    menuStepBlock: t.relation('menuStepBlock', {
      nullable: true,
      type: StepBlock
    }),

    // Creator and Content Fields
    creatorDescription: t.exposeString('creatorDescription', {
      nullable: true
    }),

    // Display Control Fields
    website: t.exposeBoolean('website', {
      nullable: true
    }),
    showShareButton: t.exposeBoolean('showShareButton', {
      nullable: true
    }),
    showLikeButton: t.exposeBoolean('showLikeButton', {
      nullable: true
    }),
    showDislikeButton: t.exposeBoolean('showDislikeButton', {
      nullable: true
    }),
    displayTitle: t.exposeString('displayTitle', {
      nullable: true,
      description: 'public title for viewers'
    }),
    showHosts: t.exposeBoolean('showHosts', {
      nullable: true
    }),
    showChatButtons: t.exposeBoolean('showChatButtons', {
      nullable: true
    }),
    showReactionButtons: t.exposeBoolean('showReactionButtons', {
      nullable: true
    }),
    showLogo: t.exposeBoolean('showLogo', {
      nullable: true
    }),
    showMenu: t.exposeBoolean('showMenu', {
      nullable: true
    }),
    showDisplayTitle: t.exposeBoolean('showDisplayTitle', {
      nullable: true
    }),
    showAssistant: t.exposeBoolean('showAssistant', {
      nullable: true,
      deprecationReason:
        'Use CardBlock.showAssistant. Removal tracked in NES-1624.'
    }),
    customizable: t.exposeBoolean('customizable', {
      nullable: true
    }),

    // UI Configuration Fields
    menuButtonIcon: t.field({
      type: JourneyMenuButtonIcon,
      nullable: true,
      resolve: (journey) => journey.menuButtonIcon
    }),
    socialNodeX: t.exposeInt('socialNodeX', {
      nullable: true
    }),
    socialNodeY: t.exposeInt('socialNodeY', {
      nullable: true
    }),

    // Relationship and Metadata Fields
    host: t.relation('host', {
      nullable: true
    }),
    team: t.relation('team'),
    tags: t.field({
      type: [Tag],
      nullable: false,
      resolve: async (journey) => {
        const journeyTags = await prisma.journeyTag.findMany({
          where: { journeyId: journey.id }
        })
        return journeyTags.map((jt) => ({ id: jt.tagId }))
      }
    }),
    // Batched across every Journey in the response. Resolving this per journey
    // fired one query per journey (each re-loading the journey, its
    // userJourneys and its team's userTeams), so a large adminJourneys result
    // opened hundreds of concurrent connections and exhausted the pg pool.
    userJourneys: t.loadableGroup({
      type: UserJourneyRef,
      nullable: true,
      resolve: (journey) => journey.id,
      group: (userJourney) => userJourney.journeyId,
      load: async (journeyIds: string[], context) => {
        if (context.type !== 'authenticated') return []
        const userId = context.user.id

        const [userJourneys, teamAccessibleJourneys] = await Promise.all([
          prisma.userJourney.findMany({
            where: { journeyId: { in: journeyIds } }
          }),
          prisma.journey.findMany({
            where: {
              id: { in: journeyIds },
              team: {
                userTeams: {
                  some: {
                    userId,
                    role: { in: [UserTeamRole.manager, UserTeamRole.member] }
                  }
                }
              }
            },
            select: { id: true }
          })
        ])

        const teamAccessibleJourneyIds = new Set(
          teamAccessibleJourneys.map(({ id }) => id)
        )
        const ownedOrEditedJourneyIds = new Set(
          userJourneys
            .filter(
              (uj) =>
                uj.userId === userId &&
                (uj.role === UserJourneyRole.owner ||
                  uj.role === UserJourneyRole.editor)
            )
            .map((uj) => uj.journeyId)
        )

        return userJourneys.filter(
          (uj) =>
            teamAccessibleJourneyIds.has(uj.journeyId) ||
            ownedOrEditedJourneyIds.has(uj.journeyId)
        )
      }
    }),
    // journeyCollections field will be added via extension in journeyCollection module
    strategySlug: t.exposeString('strategySlug', {
      nullable: true
    }),
    templateSite: t.exposeBoolean('templateSite', {
      nullable: true,
      description: 'used to see if a template has a site created for it'
    }),
    plausibleToken: t.field({
      type: 'String',
      nullable: true,
      description: 'used in a plausible share link to embed report',
      resolve: async (journey, _args, context) => {
        if (journey.plausibleToken == null) return null
        if (context.type !== 'authenticated') return null

        const journeyWithAcl = await prisma.journey.findUnique({
          where: { id: journey.id },
          include: {
            userJourneys: true,
            team: { include: { userTeams: true } }
          }
        })
        if (journeyWithAcl == null) return null
        if (!journeyAcl(Action.Update, journeyWithAcl, context.user))
          return null

        return journey.plausibleToken
      }
    }),
    fromTemplateId: t.exposeString('fromTemplateId', {
      nullable: true
    }),
    journeyCustomizationDescription: t.exposeString(
      'journeyCustomizationDescription',
      { nullable: true }
    ),
    journeyCustomizationFields: t.relation('journeyCustomizationFields', {
      nullable: false
    }),
    journeyTheme: t.relation('journeyTheme', {
      nullable: true
    }),
    blockTypenames: t.field({
      type: ['String'],
      nullable: false,
      description:
        'Distinct block typenames present on this journey (non-deleted blocks only)',
      resolve: async (journey) => {
        const blocks = await prisma.block.findMany({
          where: { journeyId: journey.id, deletedAt: null },
          select: { typename: true },
          distinct: ['typename']
        })
        return blocks
          .map((b) => b.typename)
          .filter((t): t is string => t != null && t !== '')
          .sort()
      }
    })
  })
})

// Register as a federated entity
builder.asEntity(JourneyRef, {
  key: builder.selection<{ id: string }>('id'),
  resolveReference: async (ref, context) => {
    await requireJourneyRead(ref.id, context)
    return prisma.journey.findUnique({
      where: { id: ref.id }
    })
  }
})

builder.queryField('journeySimpleGet', (t) =>
  t.field({
    type: 'Json',
    args: {
      id: t.arg({ type: 'ID', required: true })
    },
    resolve: async (_parent, { id }, context) => {
      await requireJourneyRead(id, context)
      return getSimpleJourney(id)
    }
  })
)

builder.mutationField('journeySimpleUpdate', (t) =>
  t.withAuth({ isAuthenticated: true }).field({
    type: 'Json',
    args: {
      id: t.arg({ type: 'ID', required: true }),
      journey: t.arg({ type: 'Json', required: true })
    },
    resolve: async (_parent, { id, journey }, context) => {
      // 1. Fetch journey with ACL info
      const dbJourney = await prisma.journey.findUnique({
        where: { id },
        include: {
          userJourneys: true,
          team: { include: { userTeams: true } }
        }
      })
      if (!dbJourney) throw new Error('Journey not found')

      // 2. Check ACL
      if (!journeyAcl(Action.Update, dbJourney, context.user)) {
        throw new Error('You do not have permission to update this journey')
      }

      // 3. Validate input
      const result = journeySimpleSchema.safeParse(journey)
      if (!result.success) {
        throw new Error(
          'Input journey data is invalid: ' +
            JSON.stringify(result.error.format())
        )
      }

      // 4. Update journey and blocks using the service
      await updateSimpleJourney(id, result.data)

      // 5. Return the updated journey in simple format
      return getSimpleJourney(id)
    }
  })
)

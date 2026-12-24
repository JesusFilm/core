import { Prisma, prisma } from '@core/prisma/journeys/client'
import { User } from '@core/yoga/firebaseClient'

import { logger } from '../../logger'
import { builder } from '../builder'
import { authorizeCampaignDomainAdd } from '../campaign/authorizeCampaignDomainAdd'
import { badUserInput } from '../campaign/errors'
import {
  queuePageSetChange,
  snapshotCampaignAddress
} from '../campaign/revalidateCampaign'
import { isUniqueViolation } from '../campaign/validation'

import { CustomDomainRef } from './customDomain'
import { getTeamCollectionConnection } from './getTeamCollectionConnection'
import { CustomDomainCreateInput } from './inputs'
import {
  createVercelDomain,
  deleteVercelDomain,
  isDomainValid,
  updateTeamShortLinks
} from './service'

type CustomDomainCreateArgs = typeof CustomDomainCreateInput.$inferInput

/**
 * The campaign a Campaign Domain is being added to, once the campaign allows
 * it (`authorizeCampaignDomainAdd`) and the input asks for no team routing.
 */
async function loadDomainCampaign(input: CustomDomainCreateArgs, user: User) {
  const campaign = await authorizeCampaignDomainAdd(
    String(input.campaignId),
    input.teamId,
    user
  )
  if (input.routeAllTeamJourneys === true)
    throw badUserInput(
      'a campaign domain cannot route team journeys',
      'routeAllTeamJourneys'
    )
  if (input.journeyCollectionId != null)
    throw badUserInput(
      'a campaign domain cannot serve a journey collection',
      'journeyCollectionId'
    )
  return campaign
}

/**
 * The create failed after this request had registered `name` with Vercel,
 * for instance because a concurrent create gave the campaign its domain
 * first. Remove that registration unless a row owns the name (the other
 * request may have used the same one); a Vercel failure is logged, not thrown.
 */
async function releaseVercelDomain(name: string): Promise<void> {
  try {
    const owner = await prisma.customDomain.findUnique({ where: { name } })
    if (owner != null) return
    await deleteVercelDomain(name)
  } catch (error) {
    logger.error(
      { name, error },
      'Failed to remove custom domain from Vercel after a failed create'
    )
  }
}

builder.mutationField('customDomainCreate', (t) =>
  t
    .withAuth((_parent, args) => ({
      $all: {
        isAuthenticated: true,
        isTeamManager: (
          args.input as typeof CustomDomainCreateInput.$inferInput
        ).teamId
      }
    }))
    .prismaField({
      type: CustomDomainRef,
      nullable: false,
      args: {
        input: t.arg({ type: CustomDomainCreateInput, required: true })
      },
      resolve: async (query, _parent, args, context) => {
        const { input } = args

        if (!isDomainValid(input.name))
          throw badUserInput('custom domain has invalid domain name', 'name')

        const campaign =
          input.campaignId == null
            ? null
            : await loadDomainCampaign(input, context.user)

        const journeyCollection =
          input.journeyCollectionId == null
            ? undefined
            : await getTeamCollectionConnection(
                input.journeyCollectionId,
                input.teamId
              )

        let registeredWithVercel = false
        const { customDomain, before, after } = await prisma
          .$transaction(async (tx) => {
            const before =
              campaign == null
                ? null
                : await snapshotCampaignAddress(tx, campaign.id)
            const { apexName } = await createVercelDomain(input.name)
            registeredWithVercel = true

            const data: Prisma.CustomDomainCreateInput = {
              ...(input.id != null ? { id: input.id } : {}),
              name: input.name,
              apexName,
              team: { connect: { id: input.teamId } },
              ...(journeyCollection != null ? { journeyCollection } : {}),
              routeAllTeamJourneys:
                campaign != null
                  ? false
                  : (input.routeAllTeamJourneys ?? undefined),
              ...(campaign != null
                ? { campaign: { connect: { id: campaign.id } } }
                : {})
            }

            const customDomain = await tx.customDomain.create({
              ...query,
              data
            })
            const after =
              campaign == null
                ? null
                : await snapshotCampaignAddress(tx, campaign.id)
            return { customDomain, before, after }
          })
          .catch(async (err: unknown) => {
            if (registeredWithVercel) await releaseVercelDomain(input.name)
            // Two creates raced for one campaign: the unique campaignId index
            // refused the second, which is no fault of the domain name.
            if (campaign != null && isUniqueViolation(err, 'campaignId'))
              throw badUserInput(
                'campaign already has a custom domain',
                'campaignId'
              )
            if (isUniqueViolation(err, 'name'))
              throw badUserInput('custom domain already exists', 'name')
            throw err
          })

        // A Campaign Domain serves no team journey, so no short link moves;
        // the Campaign Address moves from the Root Domain to the domain.
        if (campaign != null) {
          await queuePageSetChange(before, after)
          return customDomain
        }

        try {
          await updateTeamShortLinks(customDomain.teamId)
        } catch (error) {
          logger.error(
            { teamId: customDomain.teamId, error },
            'Failed to update team QR code short links'
          )
        }

        return customDomain
      }
    })
)

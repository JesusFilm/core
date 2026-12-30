import { prisma } from '@core/prisma/journeys/client'

import { builder } from '../builder'
import { JourneyRef } from '../journey/journey'
import { visibleJourneyWhere } from '../journey/journey.acl'

const ShortLink = builder
  .externalRef('ShortLink', builder.selection<{ id: string }>('id'))
  .implement({
    fields: (t) => ({
      id: t.exposeID('id', { nullable: false })
    })
  })

export const QrCodeRef = builder.prismaObject('QrCode', {
  shareable: true,
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    toJourneyId: t.exposeString('toJourneyId'),
    color: t.exposeString('color', { nullable: true }),
    backgroundColor: t.exposeString('backgroundColor', { nullable: true }),
    team: t.relation('team', { nullable: true }),
    journey: t.prismaField({
      type: JourneyRef,
      nullable: true,
      select: { journeyId: true },
      resolve: async (query, qrCode, _args, context) =>
        await prisma.journey.findFirst({
          ...query,
          where: {
            AND: [{ id: qrCode.journeyId }, visibleJourneyWhere(context)]
          }
        })
    }),
    shortLink: t.field({
      nullable: false,
      type: ShortLink,
      select: {
        shortLinkId: true
      },
      resolve: (qrCode) => ({ id: qrCode.shortLinkId })
    })
  })
})

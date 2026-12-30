import { GraphQLError } from 'graphql'

import { prisma } from '@core/prisma/journeys/client'

import { builder } from '../builder'

import { QrCodeRef } from './qrCode'
import { qrCodeReadAccessWhere } from './qrCode.acl'

builder.queryField('qrCode', (t) =>
  t
    .withAuth({ $any: { isAuthenticated: true, isAnonymous: true } })
    .prismaField({
      type: QrCodeRef,
      nullable: false,
      args: {
        id: t.arg({ type: 'ID', required: true })
      },
      resolve: async (query, _parent, args, context) => {
        const qrCode = await prisma.qrCode.findFirst({
          ...query,
          where: {
            AND: [
              { id: String(args.id) },
              qrCodeReadAccessWhere({
                ...context.user,
                roles: context.currentRoles
              })
            ]
          }
        })
        if (qrCode == null)
          throw new GraphQLError('qrCode not found', {
            extensions: { code: 'NOT_FOUND' }
          })
        return qrCode
      }
    })
)

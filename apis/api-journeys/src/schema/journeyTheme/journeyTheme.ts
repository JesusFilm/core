import { builder } from '../builder'

import { supportedFont } from './journeyThemeFonts'

export const JourneyThemeRef = builder.prismaObject('JourneyTheme', {
  shareable: true,
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    journeyId: t.exposeID('journeyId', { nullable: false }),
    userId: t.exposeID('userId', { nullable: false }),
    headerFont: t.string({
      nullable: true,
      resolve: (theme) => supportedFont(theme.headerFont)
    }),
    bodyFont: t.string({
      nullable: true,
      resolve: (theme) => supportedFont(theme.bodyFont)
    }),
    labelFont: t.string({
      nullable: true,
      resolve: (theme) => supportedFont(theme.labelFont)
    }),
    createdAt: t.expose('createdAt', { type: 'DateTime', nullable: false }),
    updatedAt: t.expose('updatedAt', { type: 'DateTime', nullable: false }),
    journey: t.relation('journey', { nullable: false })
  })
})

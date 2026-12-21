import { NormalizedCacheObject } from '@apollo/client'
import Stack from '@mui/material/Stack'
import { GetServerSidePropsContext } from 'next'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { NextSeo } from 'next-seo'
import { ReactElement, useEffect } from 'react'

import { useTeam } from '@core/journeys/ui/TeamProvider'

import { AiSetupBanner } from '../src/components/AiSetupBanner'
import { JourneyList } from '../src/components/JourneyList'
import { OnboardingPanel } from '../src/components/OnboardingPanel'
import { PageWrapper } from '../src/components/PageWrapper'
import { SidePanelTitle } from '../src/components/SidePanelTitle/SidePanelTitle'
import { TeamMenu } from '../src/components/Team/TeamMenu'
import { TeamSelect } from '../src/components/Team/TeamSelect'
import {
  UseTemplateDeepLink,
  useTemplateDeepLinkActive
} from '../src/components/UseTemplateDeepLink'
import { agentIssuer } from '../src/libs/agentIssuer'
import { useAuth } from '../src/libs/auth'
import {
  getAuthTokens,
  redirectToLogin,
  toUser
} from '../src/libs/auth/getAuthTokens'
import { initAndAuthApp } from '../src/libs/initAndAuthApp'
import { mcpPublicUrl } from '../src/libs/mcpPublicUrl'

export default function IndexPage(): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { user } = useAuth()
  const router = useRouter()
  const { query, activeTeam, refetch } = useTeam()

  useEffect(() => {
    if (activeTeam == null) {
      void refetch()
    }
  }, [user?.id, query, activeTeam, refetch])

  const currentContentType =
    (router?.query?.type as 'journeys' | 'templates' | 'collections') ??
    'journeys'
  const showSidePanel = currentContentType === 'journeys'
  const deepLinkActive = useTemplateDeepLinkActive()
  const showOnboardingPopover =
    router.query.onboarding === 'true' && !deepLinkActive

  const userInfo = {
    name: user?.displayName ?? '',
    email: user?.email ?? ''
  }

  return (
    <>
      <NextSeo title={t('Journeys')} />
      <PageWrapper
        user={user}
        mainBodyOverlay={
          showSidePanel ? <AiSetupBanner user={user} /> : undefined
        }
        mainHeaderChildren={
          <Stack
            direction="row"
            sx={{
              justifyContent: 'space-between',
              alignItems: 'center',
              width: '100%'
            }}
          >
            <TeamSelect onboarding={showOnboardingPopover} />
            <Stack
              direction="row"
              sx={{
                alignItems: 'center'
              }}
            >
              <TeamMenu />
            </Stack>
          </Stack>
        }
        sidePanelChildren={showSidePanel ? <OnboardingPanel /> : undefined}
        sidePanelTitle={
          showSidePanel ? (
            <SidePanelTitle name={userInfo.name} email={userInfo.email} />
          ) : undefined
        }
      >
        <JourneyList user={user} />
      </PageWrapper>
      <UseTemplateDeepLink />
    </>
  )
}

export const getServerSideProps = async (ctx: GetServerSidePropsContext) => {
  const tokens = await getAuthTokens(ctx)
  if (tokens == null) return redirectToLogin(ctx)

  const user = toUser(tokens)

  const { apolloClient, redirect, translations, flags } = await initAndAuthApp({
    user,
    locale: ctx.locale,
    resolvedUrl: ctx.resolvedUrl
  })

  if (redirect != null) return { redirect }

  return {
    props: {
      mcpOnboarding: {
        issuer: agentIssuer(process.env) ?? null,
        publicUrl: mcpPublicUrl(process.env)
      },
      userSerialized: JSON.stringify(user),
      initialApolloState: apolloClient.cache.extract() as NormalizedCacheObject,
      ...translations,
      flags
    }
  }
}

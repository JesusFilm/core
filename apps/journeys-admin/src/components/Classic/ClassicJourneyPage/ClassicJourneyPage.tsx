import { CombinedGraphQLErrors } from '@apollo/client'
import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import CircularProgress from '@mui/material/CircularProgress'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { NextSeo } from 'next-seo'
import { ReactElement, useEffect, useRef, useState } from 'react'
import { Configure, InstantSearch } from 'react-instantsearch'

import { useInstantSearchClient } from '@core/journeys/ui/algolia/InstantSearchProvider'
import { useTeam } from '@core/journeys/ui/TeamProvider'
import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import {
  GetAdminJourney,
  GetAdminJourneyVariables
} from '../../../../__generated__/GetAdminJourney'
import {
  UserJourneyOpen,
  UserJourneyOpenVariables
} from '../../../../__generated__/UserJourneyOpen'
import {
  GET_ADMIN_JOURNEY,
  USER_JOURNEY_OPEN
} from '../../../../pages/journeys/[journeyId]'
import { checkConditionalRedirect } from '../../../libs/checkConditionalRedirect'
import { AccessDenied } from '../../AccessDenied'
import { useClassicAuth } from '../libs/useClassicAuth'
import { useClassicFlags } from '../libs/useClassicFlags'
import { useClassicTranslations } from '../libs/useClassicTranslations'

const ClassicEditor = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Classic/ClassicEditor" */ '../ClassicEditor'
    ).then((mod) => mod.ClassicEditor),
  { ssr: false }
)

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some((graphQLError) => graphQLError.extensions?.code === code)
  )
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine
}

function ClassicLoading(): ReactElement {
  return (
    <Stack
      data-testid="ClassicLoading"
      sx={{ height: '100svh', alignItems: 'center', justifyContent: 'center' }}
    >
      <CircularProgress />
    </Stack>
  )
}

/**
 * The NS classic editor page, rendered entirely in the browser so it can
 * later open offline. Everything `getServerSideProps` does for the current
 * editor page happens here instead: waiting for the session, translations,
 * feature flags, the active team, the conditional redirects, the access check
 * and the template redirect.
 */
export function ClassicJourneyPage(): ReactElement {
  const router = useRouter()
  const { t } = useTranslation('apps-journeys-admin')
  const apolloClient = useApolloClient()
  const searchClient = useInstantSearchClient()
  const { authReady, user } = useClassicAuth()
  const translationsLoaded = useClassicTranslations()
  const { flags, flagsReady } = useClassicFlags(user?.id)
  const { refetch: refetchTeam } = useTeam()
  const refetchTeamRef = useRef(refetchTeam)
  refetchTeamRef.current = refetchTeam
  const [redirectChecked, setRedirectChecked] = useState(false)
  const journeyOpenedRef = useRef<string | undefined>(undefined)

  const userId = user?.id
  const journeyId =
    router.isReady && typeof router.query.journeyId === 'string'
      ? router.query.journeyId
      : undefined
  const ready = router.isReady && authReady && userId != null

  const { data, error, loading } = useQuery<
    GetAdminJourney,
    GetAdminJourneyVariables
  >(GET_ADMIN_JOURNEY, {
    variables: { id: journeyId ?? '' },
    skip: !ready || journeyId == null
  })
  const [userJourneyOpen] = useMutation<
    UserJourneyOpen,
    UserJourneyOpenVariables
  >(USER_JOURNEY_OPEN)

  const journey = data?.journey ?? undefined
  const isTemplate = journey?.template === true
  const forbidden = hasErrorCode(error, 'FORBIDDEN')
  const notFound = journey == null && hasErrorCode(error, 'NOT_FOUND')

  // no session on this device: sign in, then come back here
  useEffect(() => {
    if (!router.isReady || !authReady || userId != null || !isOnline()) return
    void router.replace(
      `/users/sign-in?redirect=${encodeURIComponent(router.asPath)}`
    )
  }, [router, authReady, userId])

  // the team query in _app runs before Firebase restores the session, so it
  // goes out unauthenticated and leaves the active team unset
  useEffect(() => {
    if (!authReady || userId == null) return
    refetchTeamRef.current().catch(() => {
      // best effort: the editor still opens without an active team
    })
  }, [authReady, userId])

  // unverified email, unaccepted terms and no team, as initAndAuthApp checks
  // on the server for every other page
  useEffect(() => {
    if (!ready) return
    let cancelled = false

    checkConditionalRedirect({ apolloClient, resolvedUrl: router.asPath })
      .then((redirect) => {
        if (cancelled) return
        if (redirect == null) {
          setRedirectChecked(true)
          return
        }
        if (redirect.destination.startsWith('/api/')) {
          window.location.assign(redirect.destination)
          return
        }
        void router.replace(redirect.destination)
      })
      .catch(() => {
        // could not be checked (offline or a network error): let the journey
        // query decide what to show
        if (!cancelled) setRedirectChecked(true)
      })

    return () => {
      cancelled = true
    }
    // run once per session and journey, not on every router change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, apolloClient, journeyId])

  useEffect(() => {
    if (notFound) void router.replace('/')
  }, [notFound, router])

  useEffect(() => {
    if (journey?.id == null) return
    if (isTemplate) {
      void router.replace(`/publisher/${journey.id}`)
      return
    }
    if (journeyOpenedRef.current === journey.id) return
    journeyOpenedRef.current = journey.id
    userJourneyOpen({ variables: { id: journey.id } }).catch(() => {
      // best effort: only bumps the journey in recently opened lists
    })
  }, [journey?.id, isTemplate, router, userJourneyOpen])

  if (forbidden)
    return (
      <>
        <NextSeo title={t('Request Access')} />
        <AccessDenied />
      </>
    )

  const failed = error != null && journey == null && !notFound && !loading
  if (failed)
    return (
      <Stack
        data-testid="ClassicLoadError"
        sx={{
          height: '100svh',
          alignItems: 'center',
          justifyContent: 'center',
          p: 4
        }}
      >
        <Typography align="center">
          {t('Something went wrong, please reload the page and try again')}
        </Typography>
      </Stack>
    )

  if (
    journey == null ||
    isTemplate ||
    !redirectChecked ||
    !translationsLoaded ||
    !flagsReady
  )
    return <ClassicLoading />

  return (
    <FlagsProvider flags={flags}>
      <InstantSearch
        searchClient={searchClient}
        indexName={process.env.NEXT_PUBLIC_ALGOLIA_INDEX ?? ''}
        stalledSearchDelay={500}
      >
        <Configure
          ruleContexts={['home_page']}
          filters="NOT restrictViewPlatforms:journeys AND published:true AND videoPublished:true AND (label:episode OR label:featureFilm OR label:segment OR label:shortFilm)"
          hitsPerPage={5}
        />
        <NextSeo
          title={
            journey.title != null
              ? t('Edit {{title}}', { title: journey.title })
              : t('Edit Journey')
          }
          description={journey.description ?? undefined}
        />
        <ClassicEditor
          journey={journey}
          selectedStepId={
            typeof router.query.stepId === 'string'
              ? router.query.stepId
              : undefined
          }
          user={user}
        />
      </InstantSearch>
    </FlagsProvider>
  )
}

import { ApolloClient, gql } from '@apollo/client'
import { signInAnonymously } from 'firebase/auth'
import { Redirect } from 'next'
import { SSRConfig } from 'next-i18next/pages'
import { serverSideTranslations } from 'next-i18next/pages/serverSideTranslations'
import { v4 as uuidv4 } from 'uuid'

import { GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS } from '@core/journeys/ui/TeamProvider'
import { GetLastActiveTeamIdAndTeams } from '@core/journeys/ui/TeamProvider/__generated__/GetLastActiveTeamIdAndTeams'
import { getLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'

import { AcceptAllInvites } from '../../../__generated__/AcceptAllInvites'
import i18nConfig from '../../../next-i18next.config'
import { createApolloClient } from '../apolloClient'
import { User } from '../auth/authContext'
import { getFirebaseAuth } from '../auth/firebase'
import { checkConditionalRedirect } from '../checkConditionalRedirect'

interface InitAndAuthAppProps {
  user?: User | null
  locale: string | undefined
  resolvedUrl?: string
  makeAccountOnAnonymous?: boolean
  allowGuest?: boolean
}

interface InitAndAuth {
  apolloClient: ApolloClient
  flags: {
    [key: string]: boolean | undefined
  }
  redirect: Redirect | undefined
  translations: SSRConfig
}

export const ACCEPT_ALL_INVITES = gql`
  mutation AcceptAllInvites {
    userTeamInviteAcceptAll {
      id
    }
    userInviteAcceptAll {
      id
    }
  }
`

export async function initAndAuthApp({
  user,
  locale,
  resolvedUrl,
  makeAccountOnAnonymous = false,
  allowGuest = false
}: InitAndAuthAppProps): Promise<InitAndAuth> {
  if (user == null && makeAccountOnAnonymous) {
    await signInAnonymously(getFirebaseAuth())
  }

  const ldUser =
    user?.id != null
      ? {
          key: user.id,
          firstName: user.displayName ?? undefined,
          email: user.email ?? undefined
        }
      : {
          key: uuidv4(),
          anonymous: true
        }

  const token = user?.token ?? null

  const [translations, launchDarklyClient] = await Promise.all([
    serverSideTranslations(
      locale ?? 'en',
      ['apps-journeys-admin', 'libs-journeys-ui'],
      i18nConfig
    ),
    getLaunchDarklyClient(ldUser)
  ])

  const flags = (await launchDarklyClient.allFlagsState(ldUser)).toJSON() as {
    [key: string]: boolean | undefined
  }

  const apolloClient = createApolloClient(token ?? undefined)

  if (token == null) {
    return { apolloClient, flags, redirect: undefined, translations }
  }
  const i18nStore = translations._nextI18Next?.initialI18nStore as
    | {
        [key: string]: { 'apps-journeys-admin': { [key: string]: string } }
      }
    | null
    | undefined
  let teamName = 'My Team'

  // t("{{ name }}'s Team") leave this comment for extract-translation runner
  if (i18nStore != null && user != null && user.displayName != null) {
    teamName =
      Object.values(i18nStore)[0]['apps-journeys-admin'][
        "{{ name }}'s Team"
      ]?.replace('{{ name }}', user.displayName) ?? teamName
  }

  const redirect =
    resolvedUrl != null
      ? await checkConditionalRedirect({
          apolloClient,
          resolvedUrl,
          teamName,
          allowGuest
        })
      : undefined

  if (
    !(redirect?.destination.startsWith('/users/verify') ?? false) &&
    user?.email != null
  ) {
    const { data } = await apolloClient.mutate<AcceptAllInvites>({
      mutation: ACCEPT_ALL_INVITES
    })

    if ((data?.userTeamInviteAcceptAll.length ?? 0) > 0) {
      await apolloClient.query<GetLastActiveTeamIdAndTeams>({
        query: GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS,
        fetchPolicy: 'network-only'
      })
    }
  }

  return { apolloClient, flags, redirect, translations }
}

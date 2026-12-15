import { NormalizedCacheObject } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import type { EmotionCache } from '@emotion/cache'
import GlobalStyles from '@mui/material/GlobalStyles'
import IconButton from '@mui/material/IconButton'
import { AppCacheProvider } from '@mui/material-nextjs/v15-pagesRouter'
import { GoogleTagManager } from '@next/third-parties/google'
import { AppProps as NextJsAppProps } from 'next/app'
import Head from 'next/head'
import { useRouter } from 'next/router'
import Script from 'next/script'
import {
  SSRConfig,
  appWithTranslation,
  useTranslation
} from 'next-i18next/pages'
import { DefaultSeo } from 'next-seo'
import { SnackbarKey, SnackbarProvider, closeSnackbar } from 'notistack'
import { Fragment, ReactElement, useEffect } from 'react'

import { TeamProvider } from '@core/journeys/ui/TeamProvider'
import { createEmotionCache } from '@core/shared/ui/createEmotionCache'
import { FlagsProvider } from '@core/shared/ui/FlagsProvider'
import XCircleContainedIcon from '@core/shared/ui/icons/XCircleContained'

import i18nConfig from '../next-i18next.config'
import { AgentPromptProvider } from '../src/components/AgentPrompt/AgentPrompt'
import {
  type McpOnboardingConfig,
  McpOnboardingProvider
} from '../src/components/McpOnboarding/McpOnboarding'
import { ThemeProvider } from '../src/components/ThemeProvider'
import { useApollo } from '../src/libs/apolloClient'
import { AuthProvider, User } from '../src/libs/auth'
import { getFirebaseAuth } from '../src/libs/auth/firebase'

import './globals.css'

getFirebaseAuth()

// Created once so client re-renders reuse it; the server passes its own cache from _document.
const clientSideEmotionCache = createEmotionCache({})

const SnackbarAction = (snackbarKey: SnackbarKey): ReactElement => (
  <IconButton
    size="small"
    aria-label="dismiss notification"
    color="inherit"
    onClick={() => closeSnackbar(snackbarKey)}
  >
    <XCircleContainedIcon />
  </IconButton>
)

type JourneysAdminAppProps = NextJsAppProps<{
  userSerialized?: string
  mcpOnboarding?: McpOnboardingConfig
  flags?: { [key: string]: boolean }
  initialApolloState?: NormalizedCacheObject
  privatePreview?: boolean
}> & {
  pageProps: SSRConfig
  emotionCache?: EmotionCache
}

function JourneysAdminApp({
  Component,
  pageProps,
  emotionCache = clientSideEmotionCache
}: JourneysAdminAppProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const router = useRouter()
  const isPrivatePreview =
    pageProps.privatePreview === true ||
    /^\/journeys\/[^/]+\/preview(?:[/?#]|$)/.test(router.asPath ?? '')
  const PageTeamProvider = isPrivatePreview ? Fragment : TeamProvider

  const user: User | null =
    pageProps.userSerialized != null
      ? JSON.parse(pageProps.userSerialized)
      : null

  const apolloClient = useApollo({
    initialState: pageProps.initialApolloState,
    token: user?.token
  })

  useEffect(() => {
    // Remove the server-side injected CSS.
    const jssStyles = document.querySelector('#jss-server-side')
    if (jssStyles != null) {
      jssStyles.parentElement?.removeChild(jssStyles)
    }
  }, [user])

  return (
    <McpOnboardingProvider value={pageProps.mcpOnboarding}>
      <FlagsProvider flags={pageProps.flags}>
        <AppCacheProvider emotionCache={emotionCache}>
          <GlobalStyles styles="@layer theme, base, mui, css, iframe, components, utilities;" />
          <ThemeProvider>
            <DefaultSeo
              titleTemplate={t('%s | Next Steps')}
              defaultTitle={t('Admin | Next Steps')}
            />
            <Head>
              <meta
                name="viewport"
                content="minimum-scale=1, initial-scale=1, width=device-width"
              />
              <link
                rel="preconnect"
                href={process.env.NEXT_PUBLIC_GATEWAY_URL}
                crossOrigin=""
              />
            </Head>
            {!isPrivatePreview &&
              process.env.NEXT_PUBLIC_DATADOG_APPLICATION_ID != null &&
              process.env.NEXT_PUBLIC_DATADOG_APPLICATION_ID !== '' &&
              process.env.NEXT_PUBLIC_DATADOG_CLIENT_TOKEN != null &&
              process.env.NEXT_PUBLIC_DATADOG_CLIENT_TOKEN !== '' && (
                <Script id="datadog-rum">
                  {`
             (function(h,o,u,n,d) {
               h=h[d]=h[d]||{q:[],onReady:function(c){h.q.push(c)}}
               d=o.createElement(u);d.async=1;d.src=n
               n=o.getElementsByTagName(u)[0];n.parentNode.insertBefore(d,n)
             })(window,document,'script','https://www.datadoghq-browser-agent.com/us1/v5/datadog-rum.js','DD_RUM')
             window.DD_RUM.onReady(function() {
               window.DD_RUM.init({
                applicationId: '${
                  process.env.NEXT_PUBLIC_DATADOG_APPLICATION_ID ?? ''
                }',
                clientToken: '${
                  process.env.NEXT_PUBLIC_DATADOG_CLIENT_TOKEN ?? ''
                }',
                site: 'datadoghq.com',
                service: 'journeys-admin',
                env: '${process.env.NEXT_PUBLIC_VERCEL_ENV ?? ''}',
                version: '${
                  process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? ''
                }',
                sampleRate: 50,
                sessionReplaySampleRate: 10,
                trackInteractions: true,
                defaultPrivacyLevel: 'mask-user-input'
               });
             })
           `}
                </Script>
              )}
            <AuthProvider user={user}>
              <ApolloProvider client={apolloClient}>
                <PageTeamProvider>
                  <SnackbarProvider
                    anchorOrigin={{
                      vertical: 'bottom',
                      horizontal: 'right'
                    }}
                    action={SnackbarAction}
                  >
                    {!isPrivatePreview && (
                      <GoogleTagManager
                        gtmId={process.env.NEXT_PUBLIC_GTM_ID ?? ''}
                        dataLayer={{ userId: user?.id ?? '' }}
                      />
                    )}
                    <AgentPromptProvider>
                      <Component {...pageProps} />
                    </AgentPromptProvider>
                  </SnackbarProvider>
                </PageTeamProvider>
              </ApolloProvider>
            </AuthProvider>
          </ThemeProvider>
        </AppCacheProvider>
      </FlagsProvider>
    </McpOnboardingProvider>
  )
}

export default appWithTranslation(JourneysAdminApp, i18nConfig)

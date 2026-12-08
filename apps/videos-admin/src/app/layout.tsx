import { AppRouterCacheProvider } from '@mui/material-nextjs/v15-appRouter'
import { ReactNode } from 'react'

import { EnvironmentBanner } from '../components/EnvironmentBanner'
import { AuthProvider } from '../libs/auth/AuthProvider'
import { getUser } from '../libs/auth/getUser'
import { SnackbarProvider } from '../libs/SnackbarProvider'

import { ApolloProvider } from './_ApolloProvider'
import { UploadVideoVariantProvider } from './_UploadVideoVariantProvider'

// Self-hosted so the build never fetches from Google Fonts (#10938).
import '@fontsource-variable/inter'

export default async function RootLayout({
  children
}: {
  children: React.ReactNode
}): Promise<ReactNode> {
  const user = await getUser()

  return (
    <html lang="en">
      <body>
        <EnvironmentBanner />
        <AuthProvider user={user}>
          <ApolloProvider user={user}>
            <SnackbarProvider
              anchorOrigin={{
                vertical: 'bottom',
                horizontal: 'right'
              }}
            >
              <UploadVideoVariantProvider>
                <AppRouterCacheProvider>{children}</AppRouterCacheProvider>
              </UploadVideoVariantProvider>
            </SnackbarProvider>
          </ApolloProvider>
        </AuthProvider>
      </body>
    </html>
  )
}

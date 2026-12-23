import { ThemeProvider } from 'next-themes'
import { ReactNode } from 'react'

import { EnvironmentBanner } from '../components/EnvironmentBanner'
import { AuthProvider } from '../libs/auth/AuthProvider'
import { getUser } from '../libs/auth/getUser'

import { ApolloProvider } from './_ApolloProvider'

import { AnchoredToastProvider, ToastProvider } from '@/components/ui/toast'

// Self-hosted so the build never fetches from Google Fonts (#10938).
// globals.css maps them to --font-sans and --font-mono.
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './globals.css'

export const metadata = {
  title: 'Short Links Admin'
}

export default async function RootLayout({
  children
}: {
  children: ReactNode
}): Promise<ReactNode> {
  const user = await getUser()

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-svh font-sans antialiased">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <EnvironmentBanner />
          <AuthProvider user={user}>
            <ApolloProvider user={user}>
              <ToastProvider position="bottom-right">
                <AnchoredToastProvider>{children}</AnchoredToastProvider>
              </ToastProvider>
            </ApolloProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}

import Box from '@mui/material/Box'
import { ReactElement } from 'react'

interface NextSeoMockProps {
  openGraph?: { url?: string }
}

/**
 * Stands in for `next-seo`'s `NextSeo`, whose tags go to `next/head` and never
 * reach the test DOM: renders the og:url it was given as `data-og-url`.
 * Use with `vi.mock('next-seo', async () => await vi.importActual('<path>/nextSeoMock'))`.
 */
export function NextSeo({ openGraph }: NextSeoMockProps): ReactElement {
  return <Box data-testid="NextSeoMock" data-og-url={openGraph?.url} />
}

import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Stack from '@mui/system/Stack'
import { GetStaticProps } from 'next'
import { serverSideTranslations } from 'next-i18next/pages/serverSideTranslations'
import { NextSeo } from 'next-seo'
import { ReactElement } from 'react'

import { TemplateGallery } from '@core/journeys/ui/TemplateGallery'
import { ThemeProvider } from '@core/shared/ui/ThemeProvider'
import { ThemeMode, ThemeName } from '@core/shared/ui/themes'

import i18nConfig from '../../next-i18next.config'
import { PageWrapper } from '../../src/components/PageWrapper'
import { getFlags } from '../../src/libs/getFlags'

function JourneysPage(): ReactElement {
  return (
    <PageWrapper>
      <NextSeo
        title="Journeys"
        description="Browse ready-made journey templates to share the gospel and help people take their next step."
      />
      <Box
        sx={{ backgroundColor: 'background.default' }}
        data-testid="JourneysPage"
      >
        <Container maxWidth="xxl">
          <Stack
            sx={{
              gap: 10
            }}
          >
            <ThemeProvider
              themeName={ThemeName.journeysAdmin}
              themeMode={ThemeMode.light}
              nested
            >
              <TemplateGallery />
            </ThemeProvider>
          </Stack>
        </Container>
      </Box>
    </PageWrapper>
  )
}

export const getStaticProps: GetStaticProps = async ({ locale }) => {
  const flags = await getFlags()

  if (flags.journeys !== true)
    return {
      revalidate: 60,
      redirect: '/',
      props: {}
    }

  return {
    revalidate: 60,
    props: {
      flags,
      ...(await serverSideTranslations(
        locale ?? 'en',
        ['apps-resources'],
        i18nConfig
      ))
    }
  }
}

export default JourneysPage

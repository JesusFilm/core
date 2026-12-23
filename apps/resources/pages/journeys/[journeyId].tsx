import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Stack from '@mui/system/Stack'
import { GetStaticPaths, GetStaticProps } from 'next'
import { useRouter } from 'next/router'
import { serverSideTranslations } from 'next-i18next/pages/serverSideTranslations'
import { NextSeo } from 'next-seo'
import { SnackbarProvider } from 'notistack'
import { ReactElement } from 'react'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { TemplateView } from '@core/journeys/ui/TemplateView'
import {
  GetJourney,
  GetJourneyVariables
} from '@core/journeys/ui/useJourneyQuery/__generated__/GetJourney'
import {
  GET_JOURNEY,
  useJourneyQuery
} from '@core/journeys/ui/useJourneyQuery/useJourneyQuery'
import {
  GetJourneys,
  GetJourneysVariables
} from '@core/journeys/ui/useJourneysQuery/__generated__/GetJourneys'
import { GET_JOURNEYS } from '@core/journeys/ui/useJourneysQuery/useJourneysQuery'
import { GetTags } from '@core/journeys/ui/useTagsQuery/__generated__/GetTags'
import { GET_TAGS } from '@core/journeys/ui/useTagsQuery/useTagsQuery'
import { ThemeProvider } from '@core/shared/ui/ThemeProvider'
import { ThemeMode, ThemeName } from '@core/shared/ui/themes'

import { IdType } from '../../__generated__/globalTypes'
import i18nConfig from '../../next-i18next.config'
import { PageWrapper } from '../../src/components/PageWrapper'
import { createApolloClient } from '../../src/libs/apolloClient'
import { getFlags } from '../../src/libs/getFlags'

interface JourneyDetailsPageProps {
  content?: GetJourney
}

export default function JourneyDetailsPage({
  content
}: JourneyDetailsPageProps): ReactElement {
  const router = useRouter()
  const { data } = useJourneyQuery({
    id: router.query.journeyId as string,
    idType: IdType.databaseId
  })
  const journey = data?.journey ?? content?.journey

  return (
    <PageWrapper>
      <NextSeo
        title={journey?.seoTitle ?? journey?.title ?? 'Journey'}
        description={
          journey?.seoDescription ??
          journey?.description ??
          'A journey template to share the gospel and help people take their next step.'
        }
      />
      <Box
        sx={{ backgroundColor: 'background.default' }}
        data-testid="JourneyDetailsPage"
      >
        <Container maxWidth="xxl">
          <Stack
            sx={{
              gap: 10
            }}
          >
            <SnackbarProvider>
              <JourneyProvider
                value={{
                  journey: data?.journey,
                  renderMode: 'admin'
                }}
              >
                <ThemeProvider
                  themeName={ThemeName.journeysAdmin}
                  themeMode={ThemeMode.light}
                  nested
                >
                  <TemplateView hideOverflow />
                </ThemeProvider>
              </JourneyProvider>
            </SnackbarProvider>
          </Stack>
        </Container>
      </Box>
    </PageWrapper>
  )
}

export const getStaticProps: GetStaticProps = async (context) => {
  if (context.params?.journeyId == null) {
    return {
      redirect: {
        destination: '/journeys',
        permanent: false
      }
    }
  }
  const journeyId = context.params.journeyId.toString()

  const apolloClient = createApolloClient()
  try {
    const { data } = await apolloClient.query<GetJourney, GetJourneyVariables>({
      query: GET_JOURNEY,
      variables: {
        id: journeyId,
        idType: IdType.databaseId
      }
    })

    const tagIds = data?.journey.tags.map((tag) => tag.id)

    // src/components/TemplateView/TemplateView.tsx useJourneysQuery
    await apolloClient.query<GetJourneys, GetJourneysVariables>({
      query: GET_JOURNEYS,
      variables: {
        where: {
          template: true,
          orderByRecent: true,
          tagIds
        }
      }
    })

    // src/components/TemplateView/TemplateTags/TemplateTags.tsx useTagsQuery
    await apolloClient.query<GetTags>({
      query: GET_TAGS
    })

    return {
      revalidate: 60,
      props: {
        content: data,
        flags: await getFlags(),
        ...(await serverSideTranslations(
          context.locale ?? 'en',
          ['apps-resources'],
          i18nConfig
        ))
      }
    }
  } catch (error) {
    if (error.message === 'journey not found') {
      return {
        revalidate: 1,
        redirect: {
          destination: '/journeys',
          permanent: false
        }
      }
    }
    throw error
  }
}

export const getStaticPaths: GetStaticPaths = () => {
  return { paths: [], fallback: 'blocking' }
}

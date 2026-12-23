import {
  GraphQLClientError,
  GraphQLTransportError,
  getGraphQLClient
} from '../gql/graphqlClient'

import { toErrorMessage } from './errorMessage'

interface LanguageValidationResponse {
  language?: {
    id: string
  } | null
}

interface VideoWithEditionsResponse {
  video?: {
    id: string
    slug: string
    videoEditions?: Array<{
      id: string
      name: string
    }>
  } | null
  language?: LanguageValidationResponse['language']
}

function describeGraphQLError(error: unknown): string {
  if (error instanceof GraphQLClientError && error.response.errors?.length) {
    return `Validation query rejected by server: ${error.response.errors[0].message}`
  }

  if (error instanceof GraphQLTransportError) {
    return `Cannot reach GraphQL endpoint ${error.endpoint} (${error.causeCode ?? 'connection failed'}). Check that GRAPHQL_ENDPOINT in .env is correct and that the backend is running and reachable from this machine.`
  }

  return `Validation query failed: ${toErrorMessage(error)}`
}

export async function validateLanguage(rawLanguageId: string): Promise<void> {
  const languageId = rawLanguageId.trim()
  if (languageId.length === 0) {
    throw new Error('Missing languageId in filename')
  }

  const client = await getGraphQLClient()

  const languageQuery = `
    query ValidateLanguage($languageId: ID!) {
      language(id: $languageId) {
        id
      }
    }
  `

  let response: LanguageValidationResponse
  try {
    response = await client.request<LanguageValidationResponse>(languageQuery, {
      languageId
    })
  } catch (error) {
    throw new Error(describeGraphQLError(error), { cause: error })
  }

  if (!response.language) {
    throw new Error(
      `Language with ID "${languageId}" does not exist in the database`
    )
  }
}

export async function validateVideoAndEdition(
  videoId: string,
  editionName: string,
  languageId: string
): Promise<{ editionId: string }> {
  console.log(
    `Validating video, edition, and language: ${videoId} / ${editionName} / ${languageId}`
  )

  if (languageId.length === 0) {
    throw new Error('Missing languageId in filename')
  }

  const client = await getGraphQLClient()

  const videoQuery = `
    query ValidateVideoAndLanguage($videoId: ID!, $languageId: ID!) {
      video(id: $videoId) {
        id
        slug
        videoEditions {
          id
          name
        }
      }
      language(id: $languageId) {
        id
      }
    }
  `

  let response: VideoWithEditionsResponse
  try {
    response = await client.request<VideoWithEditionsResponse>(videoQuery, {
      videoId,
      languageId
    })
  } catch (error) {
    throw new Error(describeGraphQLError(error), { cause: error })
  }

  if (!response.video) {
    throw new Error(`Video with ID "${videoId}" does not exist in the database`)
  }

  const editions = response.video.videoEditions || []
  const edition = editions.find(
    (e) => e.name.toLowerCase() === editionName.toLowerCase()
  )

  if (!edition) {
    throw new Error(
      `Edition "${editionName}" does not exist for video "${videoId}". Available editions: ${editions.map((e) => e.name).join(', ')}`
    )
  }

  if (!response.language) {
    throw new Error(
      `Language with ID "${languageId}" does not exist in the database`
    )
  }

  return { editionId: edition.id }
}

import { useQuery } from '@apollo/client/react'

import { graphql } from '@core/shared/gql'

export const ADMIN_JOURNEY_AI_EDITING = graphql(`
  query AdminJourneyAiEditing($id: ID!) {
    adminJourney(id: $id, idType: databaseId) {
      id
      aiEditingEnabled
    }
  }
`)

export function useAdminJourneyAiEditingQuery(id?: string) {
  return useQuery(ADMIN_JOURNEY_AI_EDITING, {
    variables: { id: id ?? '' },
    skip: id == null
  })
}

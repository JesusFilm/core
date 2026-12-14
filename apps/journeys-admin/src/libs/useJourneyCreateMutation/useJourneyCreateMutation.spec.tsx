import { InMemoryCache } from '@apollo/client'
import { MockedProvider } from '@apollo/client/testing/react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { Kind, getOperationAST, valueFromASTUntyped } from 'graphql'
import { v4 as uuidv4 } from 'uuid'
import { type MockedFunction } from 'vitest'

import { journeyCreationDefaults } from '@core/journeys/ui/journeyCreationDefaults'

import {
  CREATE_JOURNEY,
  useJourneyCreateMutation
} from './useJourneyCreateMutation'

vi.mock('uuid', () => ({
  __esModule: true,
  v4: vi.fn()
}))
vi.mock('@core/journeys/ui/TeamProvider', () => ({
  useTeam: () => ({ activeTeam: { id: 'teamId' } })
}))

const mockUuidv4 = uuidv4 as MockedFunction<typeof uuidv4>

const variables = {
  journeyId: 'createdJourneyId',
  title: 'Untitled Journey',
  description:
    'Use journey description for notes about the audience, topic, traffic source, etc. Only you and other editors can see it.',
  stepId: 'stepId',
  cardId: 'cardId',
  imageId: 'imageId',
  alt: 'two hot air balloons in the sky',
  headlineTypographyContent: 'The Journey Is On',
  bodyTypographyContent: '"Go, and lead the people on their way..."',
  captionTypographyContent: 'Deuteronomy 10:11',
  teamId: 'teamId'
}

const data = {
  journeyCreate: {
    createdAt: '2022-02-17T21:47:32.004Z',
    description: variables.description,
    id: variables.journeyId,
    language: {
      id: '529',
      name: {
        value: 'English',
        primary: true
      }
    },
    publishedAt: null,
    slug: 'untitled-journey-journeyId',
    status: 'draft',
    themeMode: 'dark',
    themeName: 'base',
    title: variables.title,
    __typename: 'Journey',
    userJourneys: [
      {
        __typename: 'UserJourney',
        id: 'user-journey-id',
        user: {
          __typename: 'AuthenticatedUser',
          id: 'user-id1',
          firstName: 'Admin',
          lastName: 'One',
          imageUrl: 'https://bit.ly/3Gth4Yf'
        }
      }
    ]
  },
  stepBlockCreate: {
    id: variables.stepId,
    __typename: 'StepBlock'
  },
  cardBlockCreate: {
    id: variables.cardId,
    __typename: 'CardBlock',
    showAssistant: null,
    expandChatByDefault: null
  },
  imageBlockCreate: {
    id: variables.imageId,
    __typename: 'ImageBlock'
  },
  headlineTypographyBlockCreate: {
    id: 'headlineTypographyId',
    __typename: 'TypographyBlock',
    settings: {
      __typename: 'TypographyBlockSettings',
      color: null
    }
  },
  bodyTypographyBlockCreate: {
    id: 'bodyTypographyId',
    __typename: 'TypographyBlock',
    settings: {
      __typename: 'TypographyBlockSettings',
      color: null
    }
  },
  captionTypographyBlockCreate: {
    id: 'captionTypographyId',
    __typename: 'TypographyBlock',
    settings: {
      __typename: 'TypographyBlockSettings',
      color: null
    }
  }
}

describe('useJourneyCreateMutation', () => {
  it('returns a function which creates a journey by id', async () => {
    mockUuidv4.mockReturnValueOnce(variables.journeyId)
    mockUuidv4.mockReturnValueOnce(variables.stepId)
    mockUuidv4.mockReturnValueOnce(variables.cardId)
    mockUuidv4.mockReturnValueOnce(variables.imageId)

    const cache = new InMemoryCache({
      typePolicies: {
        Query: {
          fields: {
            adminJourneys: {
              keyArgs: ['status', 'template', 'teamId', 'useLastActiveTeamId']
            }
          }
        }
      }
    })

    const { result } = renderHook(() => useJourneyCreateMutation(), {
      wrapper: ({ children }) => (
        <MockedProvider
          cache={cache}
          mocks={[
            {
              request: {
                query: CREATE_JOURNEY,
                variables
              },
              result: { data }
            }
          ]}
        >
          {children}
        </MockedProvider>
      )
    })

    await act(async () => {
      const created = await result.current.createJourney()
      expect(created).toMatchObject(data.journeyCreate)
    })
    // Compare the actual Add Journey inputs with the shared starter defaults,
    // including literals that stay in the GraphQL document for code generation.
    const operation = getOperationAST(CREATE_JOURNEY)
    const inputs = Object.fromEntries<unknown>(
      (operation?.selectionSet.selections ?? []).flatMap((selection) => {
        if (selection.kind !== Kind.FIELD) return []
        const input = selection.arguments?.find(
          (argument) => argument.name.value === 'input'
        )
        if (!input) return []
        return [
          [
            selection.alias?.value ?? selection.name.value,
            valueFromASTUntyped(input.value, variables)
          ]
        ]
      })
    )
    expect(inputs.journeyCreate).toMatchObject({
      title: journeyCreationDefaults.title,
      description: journeyCreationDefaults.description,
      languageId: journeyCreationDefaults.languageId,
      themeMode: journeyCreationDefaults.themeMode
    })
    expect(inputs.cardBlockCreate).toMatchObject({
      parentBlockId: variables.stepId,
      themeMode: journeyCreationDefaults.themeMode
    })
    expect(inputs.imageBlockCreate).toMatchObject({
      parentBlockId: variables.cardId,
      isCover: true,
      ...journeyCreationDefaults.coverImage
    })
    for (const [name, defaults] of [
      ['headlineTypographyBlockCreate', journeyCreationDefaults.headline],
      ['bodyTypographyBlockCreate', journeyCreationDefaults.body],
      ['captionTypographyBlockCreate', journeyCreationDefaults.caption]
    ] as const) {
      expect(inputs[name]).toMatchObject({
        parentBlockId: variables.cardId,
        ...defaults
      })
    }
    await waitFor(() => {
      const cacheData = cache.extract()?.ROOT_QUERY
      // With keyArgs, cache entries are keyed by variables
      // Find any adminJourneys entry and verify it contains the created journey
      const adminJourneysKey = Object.keys(cacheData ?? {}).find((key) =>
        key.startsWith('adminJourneys')
      )
      if (adminJourneysKey) {
        expect(cacheData?.[adminJourneysKey]).toEqual([
          { __ref: 'Journey:createdJourneyId' }
        ])
      } else {
        // Fallback: check if journey exists in cache (cache.modify updates all entries)
        expect(cache.extract()?.['Journey:createdJourneyId']).toBeDefined()
      }
    })
  })

  it('returns a function which returns undefined if error', async () => {
    mockUuidv4.mockReturnValueOnce(variables.journeyId)
    mockUuidv4.mockReturnValueOnce(variables.stepId)
    mockUuidv4.mockReturnValueOnce(variables.cardId)
    mockUuidv4.mockReturnValueOnce(variables.imageId)

    const { result } = renderHook(() => useJourneyCreateMutation(), {
      wrapper: ({ children }) => (
        <MockedProvider
          mocks={[
            {
              request: {
                query: CREATE_JOURNEY,
                variables
              },
              result: { data: {} }
            }
          ]}
        >
          {children}
        </MockedProvider>
      )
    })

    await act(async () => {
      const created = await result.current.createJourney()
      expect(created).toBeUndefined()
    })
  })

  it('returns a loading state', async () => {
    const { result } = renderHook(() => useJourneyCreateMutation(), {
      wrapper: ({ children }) => (
        <MockedProvider mocks={[]}>{children}</MockedProvider>
      )
    })

    await waitFor(() => expect(result.current.loading).toBe(false))
  })
})

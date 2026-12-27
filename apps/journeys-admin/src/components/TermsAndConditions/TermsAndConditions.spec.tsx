import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { NextRouter, useRouter } from 'next/router'
import { SnackbarProvider } from 'notistack'
import { type MockedFunction } from 'vitest'

import {
  GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS,
  TeamProvider
} from '@core/journeys/ui/TeamProvider'
import { GetLastActiveTeamIdAndTeams } from '@core/journeys/ui/TeamProvider/__generated__/GetLastActiveTeamIdAndTeams'
import { JOURNEY_DUPLICATE } from '@core/journeys/ui/useJourneyDuplicateMutation'
import { UPDATE_LAST_ACTIVE_TEAM_ID } from '@core/journeys/ui/useUpdateLastActiveTeamIdMutation'

import { JourneyDuplicate } from '../../../__generated__/JourneyDuplicate'
import { JourneyProfileCreate } from '../../../__generated__/JourneyProfileCreate'
import { TeamCreate } from '../../../__generated__/TeamCreate'
import { UpdateLastActiveTeamId } from '../../../__generated__/UpdateLastActiveTeamId'
import { User } from '../../libs/auth/authContext'
import { TEAM_CREATE } from '../../libs/useTeamCreateMutation/useTeamCreateMutation'
import { ONBOARDING_TEMPLATE_ID } from '../Team/TeamOnboarding/TeamOnboarding'
import { ThemeProvider } from '../ThemeProvider'

import { JOURNEY_PROFILE_CREATE } from './TermsAndConditions'

import { TermsAndConditions } from '.'

vi.mock('next/router', () => ({
  __esModule: true,
  useRouter: vi.fn()
}))

const mockUseAuth = vi.fn()
vi.mock('../../libs/auth', () => ({
  __esModule: true,
  useAuth: (...args: unknown[]) => mockUseAuth(...args)
}))

const mockUseRouter = useRouter as MockedFunction<typeof useRouter>

const journeyProfileCreateMock: MockLink.MockedResponse<JourneyProfileCreate> =
  {
    request: {
      query: JOURNEY_PROFILE_CREATE
    },
    result: {
      data: {
        journeyProfileCreate: {
          __typename: 'JourneyProfile',
          id: 'profile.id',
          userId: 'userId',
          acceptedTermsAt: 'date'
        }
      }
    }
  }

const teamCreateMock: MockLink.MockedResponse<TeamCreate> = {
  request: {
    query: TEAM_CREATE,
    variables: {
      input: {
        title: 'Test User & Team',
        publicTitle: 'T Team'
      }
    }
  },
  result: {
    data: {
      teamCreate: {
        id: 'teamId1',
        title: 'Test User & Team',
        publicTitle: 'T Team',
        __typename: 'Team',
        userTeams: [],
        customDomains: []
      }
    }
  }
}

const getTeams: MockLink.MockedResponse<GetLastActiveTeamIdAndTeams> = {
  request: {
    query: GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS
  },
  result: {
    data: {
      teams: [],
      getJourneyProfile: {
        __typename: 'JourneyProfile',
        id: 'journeyProfileId',
        lastActiveTeamId: null
      }
    }
  }
}

const updateLastActiveTeamIdMock: MockLink.MockedResponse<UpdateLastActiveTeamId> =
  {
    request: {
      query: UPDATE_LAST_ACTIVE_TEAM_ID,
      variables: {
        input: {
          lastActiveTeamId: 'teamId1'
        }
      }
    },
    result: {
      data: {
        journeyProfileUpdate: {
          __typename: 'JourneyProfile',
          id: 'teamId1'
        }
      }
    }
  }

const journeyDuplicateMock: MockLink.MockedResponse<JourneyDuplicate> = {
  request: {
    query: JOURNEY_DUPLICATE,
    variables: {
      id: ONBOARDING_TEMPLATE_ID,
      teamId: 'teamId1'
    }
  },
  result: {
    data: {
      journeyDuplicate: {
        __typename: 'Journey',
        id: ONBOARDING_TEMPLATE_ID,
        template: false
      }
    }
  }
}

describe('TermsAndConditions', () => {
  const push = vi.fn()

  const mockUser: User = {
    id: 'userId',
    uid: 'userId',
    email: 'test@example.com',
    displayName: 'Test User',
    photoURL: null,
    phoneNumber: null,
    emailVerified: true,
    token: 'mock-token',
    isAnonymous: false,
    providerId: ''
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({ user: mockUser })
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it('should enable next button when box is checked', async () => {
    const { getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(getByRole('button', { name: 'Next' })).toBeDisabled()
    fireEvent.click(getByRole('checkbox'))
    await waitFor(() =>
      expect(getByRole('button', { name: 'Next' })).not.toBeDisabled()
    )
    fireEvent.click(getByRole('checkbox'))
    await waitFor(() =>
      expect(getByRole('button', { name: 'Next' })).toBeDisabled()
    )
  })

  it('should create profile, team and redirect on next button click', async () => {
    mockUseRouter.mockReturnValue({
      push,
      query: { redirect: null }
    } as unknown as NextRouter)

    const journeyProfileCreateMockResult = vi
      .fn()
      .mockReturnValue(journeyProfileCreateMock.result)

    const journeyDuplicateMockResult = vi
      .fn()
      .mockReturnValue(journeyDuplicateMock.result)

    const teamCreateMockResult = vi.fn().mockReturnValue(teamCreateMock.result)

    const updateLastActiveTeamIdMockResult = vi
      .fn()
      .mockReturnValue(updateLastActiveTeamIdMock.result)

    const getTeamsMockResult = vi.fn().mockReturnValue(getTeams.result)

    const { getByRole, queryByRole } = render(
      <MockedProvider
        mocks={[
          {
            ...journeyProfileCreateMock,
            result: journeyProfileCreateMockResult
          },
          {
            ...teamCreateMock,
            result: teamCreateMockResult
          },
          // getTeams is here twice because of the query.refetch()
          {
            ...getTeams,
            result: getTeamsMockResult
          },
          {
            ...getTeams,
            result: getTeamsMockResult
          },
          {
            ...updateLastActiveTeamIdMock,
            result: updateLastActiveTeamIdMockResult
          },
          {
            ...journeyDuplicateMock,
            result: journeyDuplicateMockResult
          }
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))
    expect(getByRole('progressbar')).toBeInTheDocument()

    await waitFor(() => {
      expect(journeyProfileCreateMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(teamCreateMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(updateLastActiveTeamIdMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(journeyDuplicateMockResult).toHaveBeenCalled()
    })

    expect(push).toHaveBeenCalledWith('/?onboarding=true')
    await act(async () => {
      await waitFor(() => {
        expect(queryByRole('progressbar')).not.toBeInTheDocument()
      })
    })
  })

  it('should navigate and clear loading even if the team refetch never resolves', async () => {
    // Regression: the post-accept flow must not couple navigation or the
    // button's loading state to the background team refetch / persistence.
    // If the refetch stalls (e.g. a slow gateway), the user must still be
    // taken to the destination instead of being stranded on a spinner.
    mockUseRouter.mockReturnValue({
      push,
      query: { redirect: null }
    } as unknown as NextRouter)

    const { getByRole, queryByRole } = render(
      <MockedProvider
        mocks={[
          journeyProfileCreateMock,
          teamCreateMock,
          getTeams, // initial TeamProvider query
          { ...getTeams, delay: Infinity }, // query.refetch() never resolves
          updateLastActiveTeamIdMock,
          journeyDuplicateMock
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/?onboarding=true'))
    await waitFor(() =>
      expect(queryByRole('progressbar')).not.toBeInTheDocument()
    )
  })

  it('should swallow a forbidden journey duplicate and still move the user on', async () => {
    // Regression: a rejected journeyDuplicate (e.g. throwing "user is not
    // allowed to duplicate journey") must not strand the user on a spinner.
    // The onboarding template is best-effort — the user still gets a team and
    // is navigated to the destination, and the button resets.
    mockUseRouter.mockReturnValue({
      push,
      query: { redirect: null }
    } as unknown as NextRouter)

    const journeyDuplicateErrorMock: MockLink.MockedResponse<JourneyDuplicate> =
      {
        request: {
          query: JOURNEY_DUPLICATE,
          variables: {
            id: ONBOARDING_TEMPLATE_ID,
            teamId: 'teamId1'
          }
        },
        error: new Error('user is not allowed to duplicate journey')
      }

    const { getByRole, queryByRole } = render(
      <MockedProvider
        mocks={[
          journeyProfileCreateMock,
          teamCreateMock,
          getTeams, // initial TeamProvider query
          getTeams, // query.refetch()
          updateLastActiveTeamIdMock,
          journeyDuplicateErrorMock
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/?onboarding=true'))
    await waitFor(() =>
      expect(queryByRole('progressbar')).not.toBeInTheDocument()
    )
    expect(getByRole('button', { name: 'Next' })).not.toBeDisabled()
  })

  it.each([
    ['/custom-location', '/custom-location'],
    [
      'http://localhost/templates?name=A%26B#step',
      '/templates?name=A%26B#step'
    ],
    ['https://outside.example/path', '/?onboarding=true']
  ])('returns to %s or uses onboarding', async (redirect, expected) => {
    mockUseRouter.mockReturnValue({
      push,
      query: { redirect }
    } as unknown as NextRouter)

    const journeyProfileCreateMockResult = vi
      .fn()
      .mockReturnValue(journeyProfileCreateMock.result)

    const journeyDuplicateMockResult = vi
      .fn()
      .mockReturnValue(journeyDuplicateMock.result)

    const teamCreateMockResult = vi.fn().mockReturnValue(teamCreateMock.result)

    const updateLastActiveTeamIdMockResult = vi
      .fn()
      .mockReturnValue(updateLastActiveTeamIdMock.result)

    const getTeamsMockResult = vi.fn().mockReturnValue(getTeams.result)

    const { getByRole, queryByRole } = render(
      <MockedProvider
        mocks={[
          {
            ...journeyProfileCreateMock,
            result: journeyProfileCreateMockResult
          },
          {
            ...teamCreateMock,
            result: teamCreateMockResult
          },
          // getTeams is here twice because of the query.refetch()
          {
            ...getTeams,
            result: getTeamsMockResult
          },
          {
            ...getTeams,
            result: getTeamsMockResult
          },
          {
            ...updateLastActiveTeamIdMock,
            result: updateLastActiveTeamIdMockResult
          },
          {
            ...journeyDuplicateMock,
            result: journeyDuplicateMockResult
          }
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>,
      { wrapper: ThemeProvider }
    )

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))
    await waitFor(() => {
      expect(getByRole('progressbar')).toBeInTheDocument()
    })

    await waitFor(() => {
      expect(journeyProfileCreateMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(teamCreateMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(updateLastActiveTeamIdMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(journeyDuplicateMockResult).toHaveBeenCalled()
    })

    expect(push).toHaveBeenCalledWith(expected)
    await act(async () => {
      await waitFor(() => {
        expect(queryByRole('progressbar')).not.toBeInTheDocument()
      })
    })
  })

  it('should link to terms of use page', () => {
    const { getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(getByRole('link', { name: 'Terms of Use' })).toHaveAttribute(
      'href',
      'https://your.nextstep.is/terms-of-use'
    )
  })

  it('should link to EULA page', () => {
    const { getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(
      getByRole('link', { name: 'End User License Agreement' })
    ).toHaveAttribute(
      'href',
      'https://your.nextstep.is/end-user-license-agreement'
    )
  })

  it('should link to community guidelines page', () => {
    const { getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(getByRole('link', { name: 'Community Guidelines' })).toHaveAttribute(
      'href',
      'https://your.nextstep.is/community-guidelines'
    )
  })

  it('should use email username as displayName fallback when displayName is null', async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'userId',
        email: 'testuser@example.com',
        displayName: null,
        photoURL: null,
        phoneNumber: null,
        emailVerified: false,
        token: 'mock-token'
      } as User
    })

    mockUseRouter.mockReturnValue({
      push,
      query: { redirect: null }
    } as unknown as NextRouter)

    const teamCreateMockWithEmailUsername: MockLink.MockedResponse<TeamCreate> =
      {
        request: {
          query: TEAM_CREATE,
          variables: {
            input: {
              title: 'testuser & Team',
              publicTitle: 't Team'
            }
          }
        },
        result: {
          data: {
            teamCreate: {
              id: 'teamId1',
              title: 'testuser & Team',
              publicTitle: 't Team',
              __typename: 'Team',
              userTeams: [],
              customDomains: []
            }
          }
        }
      }

    const journeyProfileCreateMockResult = vi
      .fn()
      .mockReturnValue(journeyProfileCreateMock.result)

    const teamCreateMockResult = vi
      .fn()
      .mockReturnValue(teamCreateMockWithEmailUsername.result)

    const { getByRole } = render(
      <MockedProvider
        mocks={[
          {
            ...journeyProfileCreateMock,
            result: journeyProfileCreateMockResult
          },
          {
            ...teamCreateMockWithEmailUsername,
            result: teamCreateMockResult
          },
          getTeams,
          getTeams,
          updateLastActiveTeamIdMock,
          journeyDuplicateMock
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))

    await waitFor(() => {
      expect(teamCreateMockResult).toHaveBeenCalled()
    })
  })

  it('should return early when displayName and email are both null', async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'userId',
        email: null,
        displayName: null,
        photoURL: null,
        phoneNumber: null,
        emailVerified: false,
        token: 'mock-token'
      } as User
    })

    const journeyProfileCreateMockResult = vi
      .fn()
      .mockReturnValue(journeyProfileCreateMock.result)

    const { getByRole } = render(
      <MockedProvider
        mocks={[
          {
            ...journeyProfileCreateMock,
            result: journeyProfileCreateMockResult
          }
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))

    // Wait a bit to ensure no mutations are called
    await waitFor(() => {
      expect(journeyProfileCreateMockResult).not.toHaveBeenCalled()
    })
  })

  it.each([
    { redirect: null },
    { redirect: 'https://outside.example' },
    { redirect: ['/templates', '/reports'] }
  ])('keeps the existing team for $redirect', async ({ redirect }) => {
    mockUseRouter.mockReturnValue({
      push,
      query: { redirect }
    } as unknown as NextRouter)

    const existingTeamId = 'existingTeamId'

    const getTeamsWithExistingTeam: MockLink.MockedResponse<GetLastActiveTeamIdAndTeams> =
      {
        request: {
          query: GET_LAST_ACTIVE_TEAM_ID_AND_TEAMS
        },
        result: {
          data: {
            teams: [
              {
                id: existingTeamId,
                title: 'Existing Team',
                publicTitle: 'E Team',
                __typename: 'Team',
                userTeams: [],
                customDomains: []
              }
            ],
            getJourneyProfile: {
              __typename: 'JourneyProfile',
              id: 'journeyProfileId',
              lastActiveTeamId: null
            }
          }
        }
      }

    const updateLastActiveTeamIdForExistingTeamMock: MockLink.MockedResponse<UpdateLastActiveTeamId> =
      {
        request: {
          query: UPDATE_LAST_ACTIVE_TEAM_ID,
          variables: {
            input: {
              lastActiveTeamId: existingTeamId
            }
          }
        },
        result: {
          data: {
            journeyProfileUpdate: {
              __typename: 'JourneyProfile',
              id: existingTeamId
            }
          }
        }
      }

    const journeyProfileCreateMockResult = vi
      .fn()
      .mockReturnValue(journeyProfileCreateMock.result)

    const teamCreateMockResult = vi.fn().mockReturnValue(teamCreateMock.result)

    const journeyDuplicateMockResult = vi
      .fn()
      .mockReturnValue(journeyDuplicateMock.result)

    const updateLastActiveTeamIdMockResult = vi
      .fn()
      .mockReturnValue(updateLastActiveTeamIdForExistingTeamMock.result)

    const { getByRole, queryByRole } = render(
      <MockedProvider
        mocks={[
          {
            ...journeyProfileCreateMock,
            result: journeyProfileCreateMockResult
          },
          {
            ...teamCreateMock,
            result: teamCreateMockResult
          },
          {
            ...getTeamsWithExistingTeam
          },
          {
            ...getTeamsWithExistingTeam
          },
          {
            ...updateLastActiveTeamIdForExistingTeamMock,
            result: updateLastActiveTeamIdMockResult
          },
          {
            ...journeyDuplicateMock,
            result: journeyDuplicateMockResult
          }
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>,
      { wrapper: ThemeProvider }
    )

    // Wait for TeamProvider query to resolve with existing team data
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    fireEvent.click(getByRole('checkbox'))
    fireEvent.click(getByRole('button', { name: 'Next' }))

    await waitFor(() => {
      expect(journeyProfileCreateMockResult).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(updateLastActiveTeamIdMockResult).toHaveBeenCalled()
    })

    expect(teamCreateMockResult).not.toHaveBeenCalled()
    expect(journeyDuplicateMockResult).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/')

    await act(async () => {
      await waitFor(() => {
        expect(queryByRole('progressbar')).not.toBeInTheDocument()
      })
    })
  })

  it('should have proper accessibility attributes on checkbox', () => {
    const { getByRole } = render(
      <MockedProvider>
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    const checkbox = getByRole('checkbox')
    expect(checkbox).toHaveAttribute('aria-labelledby', 'i-agree-label')
    expect(checkbox).toHaveAttribute('tabindex', '-1')
  })

  it('should show loading spinner and disable button during submission', async () => {
    mockUseRouter.mockReturnValue({
      push,
      query: { redirect: null }
    } as unknown as NextRouter)

    const { getByRole, getByTestId } = render(
      <MockedProvider
        mocks={[
          journeyProfileCreateMock,
          teamCreateMock,
          getTeams,
          getTeams,
          updateLastActiveTeamIdMock,
          journeyDuplicateMock
        ]}
      >
        <SnackbarProvider>
          <TeamProvider>
            <TermsAndConditions />
          </TeamProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('checkbox'))
    const nextButton = getByTestId('TermsAndConditionsNextButton')

    expect(nextButton).not.toBeDisabled()
    fireEvent.click(nextButton)

    expect(nextButton).toBeDisabled()
    expect(getByRole('progressbar')).toBeInTheDocument()

    await waitFor(() => {
      expect(nextButton).not.toBeDisabled()
    })
  })
})

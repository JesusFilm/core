import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'

import {
  CreateHost,
  CreateHostVariables
} from '../../../../../../../../../__generated__/CreateHost'
import { DeleteHost } from '../../../../../../../../../__generated__/DeleteHost'
import {
  UpdateHost,
  UpdateHostVariables
} from '../../../../../../../../../__generated__/UpdateHost'
import {
  UpdateJourneyHost,
  UpdateJourneyHostVariables
} from '../../../../../../../../../__generated__/UpdateJourneyHost'
import {
  defaultHost,
  journey
} from '../../../../../../../../libs/useHostCreate/useHostCreate.mocks'
import { CREATE_HOST } from '../../../../../../../../libs/useHostCreateMutation'
import { UPDATE_HOST } from '../../../../../../../../libs/useHostUpdateMutation'
import { UPDATE_JOURNEY_HOST } from '../../../../../../../../libs/useUpdateJourneyHostMutation/useUpdateJourneyHostMutation'
import { ThemeProvider } from '../../../../../../../ThemeProvider'

import { DELETE_HOST, HostForm } from './HostForm'

vi.mock('uuid', () => ({
  __esModule: true,
  v4: vi.fn()
}))

vi.mock('react-i18next', () => ({
  __esModule: true,
  useTranslation: () => {
    return {
      t: (str: string) => str
    }
  }
}))

describe('HostForm', () => {
  const updateJourneyHostMock: MockLink.MockedResponse<
    UpdateJourneyHost,
    UpdateJourneyHostVariables
  > = {
    request: {
      query: UPDATE_JOURNEY_HOST,
      variables: { id: 'journeyId', input: { hostId: 'host.id' } }
    },
    result: {
      data: {
        journeyUpdate: {
          __typename: 'Journey',
          id: 'journeyId',
          host: {
            __typename: 'Host',
            id: 'host.id'
          }
        }
      }
    }
  }

  it('should render a create host form', async () => {
    const handleSelection = vi.fn()
    const { getByRole, getByTestId, getByText } = render(
      <MockedProvider>
        <ThemeProvider>
          <JourneyProvider
            value={{
              journey: { ...journey, host: null },
              renderMode: 'admin'
            }}
          >
            <HostForm
              handleSelection={handleSelection}
              getAllTeamHostsQuery={vi.fn()}
            />
          </JourneyProvider>
        </ThemeProvider>
      </MockedProvider>
    )

    expect(getByRole('button', { name: 'Back' })).toBeInTheDocument()
    expect(getByRole('textbox', { name: 'Host Name' })).toHaveAttribute(
      'value',
      ''
    )
    expect(
      screen.queryByRole('textbox', { name: 'Location' })
    ).not.toBeInTheDocument()
    expect(getByTestId('avatar1').firstChild).toHaveAttribute(
      'data-testid',
      'UserProfile2Icon'
    )
    expect(getByTestId('avatar2').firstChild).toHaveAttribute(
      'data-testid',
      'Plus2Icon'
    )
    expect(getByTestId('AlertCircleIcon')).toBeInTheDocument()
    expect(
      getByText(
        'Edits: Making changes here will apply to all journeys that share this Host.'
      )
    ).toBeInTheDocument()
  })

  it('should render an edit host form', async () => {
    const { getByRole, getByAltText, getByText, getByTestId } = render(
      <MockedProvider>
        <ThemeProvider>
          <JourneyProvider value={{ journey, renderMode: 'admin' }}>
            <HostForm
              handleSelection={vi.fn()}
              getAllTeamHostsQuery={vi.fn()}
            />
          </JourneyProvider>
        </ThemeProvider>
      </MockedProvider>
    )

    expect(getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    expect(getByRole('textbox', { name: 'Host Name' })).toHaveAttribute(
      'value',
      'Cru International · Florida, USA'
    )
    expect(
      screen.queryByRole('textbox', { name: 'Location' })
    ).not.toBeInTheDocument()
    expect(getByAltText('avatar1')).toHaveAttribute('src', defaultHost.src1)
    expect(getByAltText('avatar2')).toHaveAttribute('src', defaultHost.src2)
    expect(getByTestId('AlertCircleIcon')).toBeInTheDocument()
    expect(
      getByText(
        'Edits: Making changes here will apply to all journeys that share this Host.'
      )
    ).toBeInTheDocument()
  })

  it('should navigate to list on back button click', () => {
    const handleSelection = vi.fn()
    const { getByRole } = render(
      <MockedProvider>
        <ThemeProvider>
          <JourneyProvider
            value={{
              journey: { ...journey, host: null },
              renderMode: 'admin'
            }}
          >
            <HostForm
              handleSelection={handleSelection}
              getAllTeamHostsQuery={vi.fn()}
            />
          </JourneyProvider>
        </ThemeProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('button', { name: 'Back' }))
    expect(handleSelection).toHaveBeenCalledWith('list')
  })

  it('should delete and update journey host on clear button click', async () => {
    const updateJourneyHostMock: MockLink.MockedResponse<
      UpdateJourneyHost,
      UpdateJourneyHostVariables
    > = {
      request: {
        query: UPDATE_JOURNEY_HOST,
        variables: {
          id: journey.id,
          input: {
            hostId: null
          }
        }
      },
      result: vi.fn(() => ({
        data: {
          journeyUpdate: {
            __typename: 'Journey',
            id: journey.id,
            host: {
              __typename: 'Host',
              id: defaultHost.id
            }
          }
        }
      })) as MockLink.MockedResponse<
        UpdateJourneyHost,
        UpdateJourneyHostVariables
      >['result']
    }

    const hostDeleteMock: MockLink.MockedResponse<DeleteHost> = {
      request: {
        query: DELETE_HOST,
        variables: {
          id: defaultHost.id,
          teamId: journey.team?.id
        }
      },
      result: vi.fn(() => ({
        data: {
          hostDelete: {
            __typename: 'Host',
            id: defaultHost.id
          }
        }
      })) as MockLink.MockedResponse<DeleteHost>['result']
    }

    const handleSelection = vi.fn()
    const mockGetAllTeamHostsQuery = vi.fn()
    const { getByRole } = render(
      <MockedProvider mocks={[hostDeleteMock, updateJourneyHostMock]}>
        <ThemeProvider>
          <JourneyProvider value={{ journey, renderMode: 'admin' }}>
            <HostForm
              handleSelection={handleSelection}
              getAllTeamHostsQuery={mockGetAllTeamHostsQuery}
            />
          </JourneyProvider>
        </ThemeProvider>
      </MockedProvider>
    )

    fireEvent.click(getByRole('button', { name: 'Clear' }))

    await waitFor(() => expect(hostDeleteMock.result).toHaveBeenCalled())
    expect(updateJourneyHostMock.result).toHaveBeenCalled()
    expect(mockGetAllTeamHostsQuery).toHaveBeenCalledWith({
      variables: { teamId: journey.team?.id }
    })
    expect(handleSelection).toHaveBeenCalledWith('selection')
  })

  it('should move the location into the name and clear it on title change', async () => {
    const updateHostMock: MockLink.MockedResponse<
      UpdateHost,
      UpdateHostVariables
    > = {
      request: {
        query: UPDATE_HOST,
        variables: {
          id: 'hostId',
          teamId: 'team.id',
          input: {
            title: 'Someone',
            location: ''
          }
        }
      },
      result: {
        data: {
          hostUpdate: {
            id: 'hostId',
            __typename: 'Host',
            title: 'Someone',
            location: '',
            src1: 'imageSrc1',
            src2: 'imageSrc2'
          }
        }
      }
    }

    const mockHostUpdateResult = vi.fn().mockReturnValue(updateHostMock.result)

    const handleSelection = vi.fn()
    const mockGetAllTeamHostsQuery = vi.fn()
    render(
      <SnackbarProvider>
        <MockedProvider
          mocks={[{ ...updateHostMock, result: mockHostUpdateResult }]}
        >
          <ThemeProvider>
            <JourneyProvider value={{ journey, renderMode: 'admin' }}>
              <HostForm
                handleSelection={handleSelection}
                getAllTeamHostsQuery={mockGetAllTeamHostsQuery}
              />
            </JourneyProvider>
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const input = screen.getByRole('textbox', { name: 'Host Name' })
    fireEvent.change(input, { target: { value: 'Someone' } })
    fireEvent.submit(input)
    await waitFor(() => {
      expect(mockHostUpdateResult).toHaveBeenCalled()
    })
  })

  it('should call createhost mutation on title change if host does not exist', async () => {
    const hostCreateMock: MockLink.MockedResponse<
      CreateHost,
      CreateHostVariables
    > = {
      request: {
        query: CREATE_HOST,
        variables: {
          teamId: 'team.id',
          input: { title: 'value' }
        }
      },
      result: {
        data: {
          hostCreate: {
            __typename: 'Host',
            id: 'host.id',
            title: 'value'
          }
        }
      }
    }

    const mockCreateResult = vi.fn().mockReturnValue(hostCreateMock.result)
    const mockJourneyUpdateResult = vi
      .fn()
      .mockReturnValue(updateJourneyHostMock.result)
    const handleSelection = vi.fn()
    const mockGetAllTeamHostsQuery = vi.fn()

    render(
      <MockedProvider
        mocks={[
          { ...hostCreateMock, result: mockCreateResult },
          { ...updateJourneyHostMock, result: mockJourneyUpdateResult }
        ]}
      >
        <JourneyProvider
          value={{ journey: { ...journey, host: null }, renderMode: 'admin' }}
        >
          <HostForm
            handleSelection={handleSelection}
            getAllTeamHostsQuery={mockGetAllTeamHostsQuery}
          />
        </JourneyProvider>
      </MockedProvider>
    )

    const input = screen.getByRole('textbox', { name: 'Host Name' })
    fireEvent.change(input, { target: { value: 'value' } })
    fireEvent.submit(input)
    await waitFor(() => {
      expect(mockCreateResult).toHaveBeenCalled()
    })
  })

  it('should prefill the name with the location of a nameless host', () => {
    render(
      <SnackbarProvider>
        <MockedProvider>
          <ThemeProvider>
            <JourneyProvider
              value={{
                journey: { ...journey, host: { ...defaultHost, title: '' } },
                renderMode: 'admin'
              }}
            >
              <HostForm
                handleSelection={vi.fn()}
                getAllTeamHostsQuery={vi.fn()}
              />
            </JourneyProvider>
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    expect(screen.getByRole('textbox', { name: 'Host Name' })).toHaveValue(
      'Florida, USA'
    )
  })

  it('should only update the title when the host has no location', async () => {
    const updateHostMock: MockLink.MockedResponse<
      UpdateHost,
      UpdateHostVariables
    > = {
      request: {
        query: UPDATE_HOST,
        variables: {
          id: 'hostId',
          teamId: 'team.id',
          input: { title: 'Someone' }
        }
      },
      result: {
        data: {
          hostUpdate: {
            id: 'hostId',
            __typename: 'Host',
            title: 'Someone',
            location: null,
            src1: 'imageSrc1',
            src2: 'imageSrc2'
          }
        }
      }
    }
    const mockHostUpdateResult = vi.fn().mockReturnValue(updateHostMock.result)

    render(
      <SnackbarProvider>
        <MockedProvider
          mocks={[{ ...updateHostMock, result: mockHostUpdateResult }]}
        >
          <ThemeProvider>
            <JourneyProvider
              value={{
                journey: {
                  ...journey,
                  host: { ...defaultHost, location: null }
                },
                renderMode: 'admin'
              }}
            >
              <HostForm
                handleSelection={vi.fn()}
                getAllTeamHostsQuery={vi.fn()}
              />
            </JourneyProvider>
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const input = screen.getByRole('textbox', { name: 'Host Name' })
    expect(input).toHaveValue('Cru International')
    fireEvent.change(input, { target: { value: 'Someone' } })
    fireEvent.submit(input)
    await waitFor(() => expect(mockHostUpdateResult).toHaveBeenCalled())
  })

  it('should clear a whitespace-only location on title change', async () => {
    const updateHostMock: MockLink.MockedResponse<
      UpdateHost,
      UpdateHostVariables
    > = {
      request: {
        query: UPDATE_HOST,
        variables: {
          id: 'hostId',
          teamId: 'team.id',
          input: { title: 'Someone', location: '' }
        }
      },
      result: {
        data: {
          hostUpdate: {
            id: 'hostId',
            __typename: 'Host',
            title: 'Someone',
            location: '',
            src1: 'imageSrc1',
            src2: 'imageSrc2'
          }
        }
      }
    }
    const mockHostUpdateResult = vi.fn().mockReturnValue(updateHostMock.result)

    render(
      <SnackbarProvider>
        <MockedProvider
          mocks={[{ ...updateHostMock, result: mockHostUpdateResult }]}
        >
          <ThemeProvider>
            <JourneyProvider
              value={{
                journey: {
                  ...journey,
                  host: { ...defaultHost, location: '   ' }
                },
                renderMode: 'admin'
              }}
            >
              <HostForm
                handleSelection={vi.fn()}
                getAllTeamHostsQuery={vi.fn()}
              />
            </JourneyProvider>
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const input = screen.getByRole('textbox', { name: 'Host Name' })
    expect(input).toHaveValue('Cru International')
    fireEvent.change(input, { target: { value: 'Someone' } })
    fireEvent.submit(input)
    await waitFor(() => expect(mockHostUpdateResult).toHaveBeenCalled())
  })

  it('should not create a host when the name is blank', async () => {
    const mockCreateResult = vi.fn(() => ({
      data: {
        hostCreate: { __typename: 'Host' as const, id: 'host.id', title: '' }
      }
    }))
    const hostCreateMock: MockLink.MockedResponse<
      CreateHost,
      CreateHostVariables
    > = {
      request: {
        query: CREATE_HOST,
        variables: { teamId: 'team.id', input: { title: '' } }
      },
      result: mockCreateResult
    }

    render(
      <SnackbarProvider>
        <MockedProvider mocks={[hostCreateMock]}>
          <ThemeProvider>
            <JourneyProvider
              value={{
                journey: { ...journey, host: null },
                renderMode: 'admin'
              }}
            >
              <HostForm
                handleSelection={vi.fn()}
                getAllTeamHostsQuery={vi.fn()}
              />
            </JourneyProvider>
          </ThemeProvider>
        </MockedProvider>
      </SnackbarProvider>
    )

    const input = screen.getByRole('textbox', { name: 'Host Name' })
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.submit(input)

    await waitFor(() =>
      expect(screen.getByText('Please enter a host name')).toBeInTheDocument()
    )
    expect(mockCreateResult).not.toHaveBeenCalled()
  })
})

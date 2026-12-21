import { ApolloLink } from '@apollo/client'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Button from '@mui/material/Button'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { SnackbarProvider } from 'notistack'
import { useState } from 'react'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'
import { getLanguagesMock } from '@core/journeys/ui/useLanguagesQuery/useLanguagesQuery.mock'

import {
  cancelEditorDrafts,
  hasUnsavedEditorDraft
} from '../../../../../libs/useAdminJourneyQuery/editorSnapshot'
import { getTitleDescLanguageUpdateMock } from '../../../../../libs/useTitleDescLanguageUpdateMutation/useTitleDescLanguageUpdateMutation.mock'
import {
  JOURNEY_AI_EDITING,
  JOURNEY_AI_EDITING_SET
} from '../../../../JourneyAiEditing/JourneyAiEditing'
import { journey } from '../../../../JourneyList/ActiveJourneyList/ActivePriorityList/ActiveJourneyListData'

import { JourneyDetailsDialog } from '.'

const onClose = vi.fn()
const flags = vi.hoisted(() => ({ nextstepsMcp: false }))
vi.mock('@core/shared/ui/FlagsProvider', () => ({ useFlags: () => flags }))
vi.mock('uuid', () => ({ v4: () => 'details-request' }))

const aiState = {
  __typename: 'JourneyAiEditingState' as const,
  journeyId: defaultJourney.id,
  enabled: false,
  generation: '0',
  revision: '7',
  status: 'OFF',
  changeId: null
}
const enabledAiState = {
  ...aiState,
  enabled: true,
  generation: '1',
  revision: '8',
  status: 'ON'
}
const aiQuery = (state = aiState) => ({
  request: { query: JOURNEY_AI_EDITING, variables: { id: defaultJourney.id } },
  result: { data: { journeyAiEditing: state } },
  maxUsageCount: Number.POSITIVE_INFINITY,
  delay: 0
})
const aiMutation = {
  query: JOURNEY_AI_EDITING_SET,
  variables: {
    id: defaultJourney.id,
    enabled: true,
    expectedRevision: '7',
    expectedGeneration: '0',
    requestId: 'details-request'
  }
}

function DialogHarness() {
  const [open, setOpen] = useState(true)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Reopen details</Button>
      <JourneyDetailsDialog
        open={open}
        onClose={() => {
          onClose()
          setOpen(false)
        }}
      />
    </>
  )
}

function renderAiEditingDialog(mocks: MockLink.MockedResponse[]) {
  flags.nextstepsMcp = true
  const write = vi.fn()
  const link = new ApolloLink((operation, forward) => {
    if (operation.operationType === 'mutation') write(operation.operationName)
    return forward(operation)
  }).concat(new MockLink([...mocks, getLanguagesMock]))
  render(
    <MockedProvider link={link}>
      <SnackbarProvider>
        <JourneyProvider
          value={{ journey: defaultJourney, renderMode: 'admin' }}
        >
          <DialogHarness />
        </JourneyProvider>
      </SnackbarProvider>
    </MockedProvider>
  )
  return write
}

vi.mock('@mui/material/useMediaQuery')

describe('JourneyDetailsDialog', () => {
  beforeEach(() => {
    flags.nextstepsMcp = false
    onClose.mockClear()
  })

  it('loads an enabled setting without showing Off and keeps saved guidance when cancelling a disable', async () => {
    const write = renderAiEditingDialog([
      { ...aiQuery(enabledAiState), delay: 80 }
    ])
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByText('Off')).not.toBeInTheDocument()
    const control = await screen.findByRole('switch')
    expect(control).toBeChecked()
    fireEvent.click(control)
    expect(control).not.toBeChecked()
    expect(screen.getByText(/Use NextSteps MCP to open/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reopen details' }))
    expect(await screen.findByRole('switch')).toBeChecked()
    expect(write).not.toHaveBeenCalled()
  })

  it('discards an AI editing draft on MCP cancellation without writing', async () => {
    const write = renderAiEditingDialog([aiQuery()])
    const control = await screen.findByRole('switch')
    fireEvent.click(control)
    expect(control).toBeChecked()
    expect(hasUnsavedEditorDraft()).toBe(true)
    act(() => cancelEditorDrafts())
    await waitFor(() => expect(screen.getByRole('switch')).not.toBeChecked())
    expect(hasUnsavedEditorDraft()).toBe(false)
    expect(write).not.toHaveBeenCalled()
  })

  it('does not submit an AI editing change when saving details fails', async () => {
    const details = getTitleDescLanguageUpdateMock({
      title: 'Changed title',
      description: defaultJourney.description,
      languageId: '529'
    })
    const write = renderAiEditingDialog([
      aiQuery(),
      { request: details.request, error: new Error('details unavailable') }
    ])
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Changed title' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(
      await screen.findByText(
        'Journey details update failed. Reload the page or try again.'
      )
    ).toBeVisible()
    expect(onClose).not.toHaveBeenCalled()
    expect(write.mock.calls).toEqual([['TitleDescLanguageUpdate']])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    expect(screen.getByRole('switch')).toBeChecked()
  })

  it('saves details before refreshing the revision used for the staged AI change', async () => {
    const details = getTitleDescLanguageUpdateMock({
      title: 'Changed title',
      description: defaultJourney.description,
      languageId: '529'
    })
    let savedState = aiState
    const write = renderAiEditingDialog([
      {
        ...aiQuery(),
        result: () => ({ data: { journeyAiEditing: savedState } })
      },
      {
        request: details.request,
        result: () => {
          savedState = { ...aiState, revision: '8' }
          return {
            data: {
              journeyUpdate: {
                ...details.result.data.journeyUpdate,
                updatedAt: null
              }
            }
          }
        }
      },
      {
        request: {
          ...aiMutation,
          variables: { ...aiMutation.variables, expectedRevision: '8' }
        },
        result: () => {
          savedState = { ...enabledAiState, revision: '9' }
          return { data: { journeyAiEditingSet: savedState } }
        }
      }
    ])
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Changed title' }
    })
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write.mock.calls).toEqual([
      ['TitleDescLanguageUpdate'],
      ['JourneyAiEditingSet']
    ])
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reopen details' }))
    expect(await screen.findByRole('switch')).toBeChecked()
  })

  it('keeps a conflicting save open with the saved state available for review', async () => {
    const write = renderAiEditingDialog([
      aiQuery(),
      {
        request: aiMutation,
        result: {
          data: { journeyAiEditingSet: { ...aiState, status: 'CONFLICT' } }
        }
      }
    ])
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The journey changed'
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(write).toHaveBeenCalledExactlyOnceWith('JourneyAiEditingSet')
    expect(screen.getByRole('status')).not.toHaveTextContent(/^On$/)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    expect(screen.getByRole('switch')).toBeEnabled()
  })

  it('does not write an unchanged AI setting after toggling back', async () => {
    const write = renderAiEditingDialog([aiQuery()])
    const control = await screen.findByRole('switch')
    fireEvent.click(control)
    fireEvent.click(control)
    expect(control).not.toBeChecked()
    expect(hasUnsavedEditorDraft()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write).not.toHaveBeenCalled()
  })

  it('stages AI editing without a write and discards it when cancelled and reopened', async () => {
    const save = vi.fn(() => ({
      data: { journeyAiEditingSet: enabledAiState }
    }))
    const write = renderAiEditingDialog([
      aiQuery(),
      { request: aiMutation, result: save }
    ])
    const control = await screen.findByRole('switch', {
      name: 'Allow AI editing'
    })
    await waitFor(() => expect(control).toBeEnabled())
    fireEvent.click(control)
    expect(control).toBeChecked()
    expect(hasUnsavedEditorDraft()).toBe(true)
    expect(
      screen.queryByText(/Use NextSteps MCP to open/)
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reopen details' }))
    const reopenedControl = await screen.findByRole('switch')
    await waitFor(() => expect(reopenedControl).toBeEnabled())
    expect(reopenedControl).not.toBeChecked()
    expect(save).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('applies staged AI editing only on Save and waits for confirmation before closing', async () => {
    const save = vi.fn(() => ({
      data: { journeyAiEditingSet: enabledAiState }
    }))
    const write = renderAiEditingDialog([
      aiQuery(),
      { request: aiMutation, result: save, delay: 80 }
    ])
    const control = await screen.findByRole('switch')
    await waitFor(() => expect(control).toBeEnabled())
    fireEvent.click(control)
    expect(control).toBeChecked()
    expect(save).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })

  it('keeps a failed AI save visible and retries the same request on Save', async () => {
    const retry = vi.fn(() => ({
      data: { journeyAiEditingSet: enabledAiState }
    }))
    const write = renderAiEditingDialog([
      aiQuery(),
      { request: aiMutation, error: new Error('unavailable') },
      { request: aiMutation, result: retry }
    ])
    const control = await screen.findByRole('switch')
    await waitFor(() => expect(control).toBeEnabled())
    fireEvent.click(control)
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The setting could not be confirmed'
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(
      screen.queryByText(/Use NextSteps MCP to open/)
    ).not.toBeInTheDocument()
    const saveButton = screen.getByRole('button', { name: 'Save' })
    await waitFor(() => expect(saveButton).toBeEnabled())
    fireEvent.click(saveButton)
    await waitFor(() => expect(retry).toHaveBeenCalledOnce())
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })

  it('discards unchanged details drafts on MCP cancellation without submitting', async () => {
    const mock = getTitleDescLanguageUpdateMock({
      title: 'Uncommitted title',
      description: defaultJourney.description,
      languageId: '529'
    })
    const result = vi.fn(() => ({ data: { journeyUpdate: defaultJourney } }))
    render(
      <MockedProvider mocks={[{ ...mock, result }, getLanguagesMock]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{ journey: defaultJourney, renderMode: 'admin' }}
          >
            <JourneyDetailsDialog open onClose={onClose} />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    const input = screen.getByRole('textbox', { name: 'Title' })
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'Uncommitted title' } })
    expect(hasUnsavedEditorDraft()).toBe(true)
    act(() => cancelEditorDrafts())
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        defaultJourney.title
      )
    )
    expect(hasUnsavedEditorDraft()).toBe(false)
    expect(result).not.toHaveBeenCalled()
  })

  it('should not set journey title on close', async () => {
    const mock = getTitleDescLanguageUpdateMock({
      title: 'New Journey',
      description: 'Description',
      languageId: '529'
    })
    render(
      <MockedProvider mocks={[{ ...mock }]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: defaultJourney,
              renderMode: 'admin'
            }}
          >
            <JourneyDetailsDialog open onClose={onClose} />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    await userEvent.type(screen.getAllByRole('textbox')[0], 'New Journey')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(journey.title).not.toBe('New Journey')
  })

  it('should update journey title, description and language on submit', async () => {
    const result = vi.fn(() => ({
      data: {
        journeyUpdate: {
          __typename: 'Journey',
          id: defaultJourney.id,
          title: 'Changed Title',
          description: 'Changed Description',
          language: {
            __typename: 'Language',
            id: '496',
            bcp47: null,
            iso3: null,
            name: [
              {
                __typename: 'LanguageName',
                value: 'Français',
                primary: true
              },
              {
                value: 'French',
                primary: false,
                __typename: 'LanguageName'
              }
            ]
          }
        }
      }
    }))

    const mock = getTitleDescLanguageUpdateMock({
      title: 'Changed Title',
      description: 'Changed Description',
      languageId: '496'
    })
    render(
      <MockedProvider mocks={[{ ...mock, result }, getLanguagesMock]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: defaultJourney,
              renderMode: 'admin'
            }}
          >
            <JourneyDetailsDialog open onClose={onClose} />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.change(screen.getAllByRole('textbox')[0], {
      target: { value: 'Changed Title' }
    })

    fireEvent.change(screen.getAllByRole('textbox')[1], {
      target: { value: 'Changed Description' }
    })

    fireEvent.focus(screen.getByRole('combobox'))
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    await waitFor(() => screen.getByRole('option', { name: 'French Français' }))
    fireEvent.click(screen.getByRole('option', { name: 'French Français' }))

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(result).toHaveBeenCalled()
    })
  })

  it('shows notistack error alert when title fails to update', async () => {
    const mock = getTitleDescLanguageUpdateMock({
      title: 'Changed Title',
      description: 'Changed Description',
      languageId: '496'
    })
    render(
      <MockedProvider mocks={[{ ...mock }]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: defaultJourney,
              renderMode: 'admin'
            }}
          >
            <JourneyDetailsDialog open onClose={onClose} />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.change(screen.getAllByRole('textbox')[0], {
      target: { value: 'New Journey' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(
        screen.getByText(
          'Journey details update failed. Reload the page or try again.'
        )
      ).toBeInTheDocument()
    )
  })

  it('should require the title field', async () => {
    const result = vi.fn(() => ({
      data: {
        journeyUpdate: {
          __typename: 'Journey',
          id: defaultJourney.id,
          title: 'Changed Title',
          description: 'Changed Description',
          language: {
            __typename: 'Language',
            id: '496',
            bcp47: null,
            iso3: null,
            name: [
              {
                __typename: 'LanguageName',
                value: 'Français',
                primary: true
              },
              {
                value: 'French',
                primary: false,
                __typename: 'LanguageName'
              }
            ]
          }
        }
      }
    }))
    const mock = getTitleDescLanguageUpdateMock({
      title: 'Changed Title',
      description: 'Changed Description',
      languageId: '496'
    })
    render(
      <MockedProvider mocks={[{ ...mock }]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: defaultJourney,
              renderMode: 'admin'
            }}
          >
            <JourneyDetailsDialog open onClose={onClose} />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    fireEvent.change(screen.getAllByRole('textbox')[0], {
      target: { value: '' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByText('Required')).toBeInTheDocument()
    )
    await waitFor(() => expect(result).not.toHaveBeenCalled())
  })
})

import { ApolloLink, InMemoryCache, gql } from '@apollo/client'
import { useFragment } from '@apollo/client/react'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Button from '@mui/material/Button'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { SnackbarProvider } from 'notistack'
import { useEffect, useState } from 'react'
import { Observable } from 'rxjs'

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

const journeyDetailsFragment = gql`
  fragment JourneyDetailsTestFields on Journey {
    title
    description
    language {
      id
      bcp47
      iso3
      name {
        value
        primary
      }
    }
  }
`

type JourneyDetails = Pick<
  typeof defaultJourney,
  'title' | 'description' | 'language'
>

function DialogHarness({
  syncJourneyDetails = false,
  onDetailsRefresh
}: {
  syncJourneyDetails?: boolean
  onDetailsRefresh?: (details: JourneyDetails) => void
}) {
  const [open, setOpen] = useState(true)
  const { data, complete } = useFragment<
    Pick<typeof defaultJourney, 'title' | 'description' | 'language'>
  >({
    fragment: journeyDetailsFragment,
    from: { __typename: 'Journey', id: defaultJourney.id }
  })
  useEffect(() => {
    if (complete) onDetailsRefresh?.(data)
  }, [complete, data, onDetailsRefresh])
  return (
    <>
      <Button onClick={() => setOpen(true)}>Reopen details</Button>
      <Button onClick={() => setOpen(false)}>Hide details externally</Button>
      <JourneyProvider
        value={{
          journey: {
            ...defaultJourney,
            ...(syncJourneyDetails && complete ? data : {})
          },
          renderMode: 'admin'
        }}
      >
        <JourneyDetailsDialog
          open={open}
          onClose={() => {
            onClose()
            setOpen(false)
          }}
        />
      </JourneyProvider>
    </>
  )
}

function renderAiEditingDialog(
  mocks: MockLink.MockedResponse[],
  {
    syncJourneyDetails = false,
    onDetailsRefresh,
    detailsLink,
    cache = new InMemoryCache()
  }: {
    syncJourneyDetails?: boolean
    onDetailsRefresh?: (details: JourneyDetails) => void
    detailsLink?: ApolloLink
    cache?: InMemoryCache
  } = {}
) {
  flags.nextstepsMcp = true
  cache.writeFragment({
    id: cache.identify({ __typename: 'Journey', id: defaultJourney.id }),
    fragment: journeyDetailsFragment,
    data: defaultJourney
  })
  const write = vi.fn()
  const writeLink = new ApolloLink((operation, forward) => {
    if (operation.operationType === 'mutation') write(operation.operationName)
    return forward(operation)
  })
  const link = ApolloLink.from([
    writeLink,
    ...(detailsLink ? [detailsLink] : []),
    new MockLink([...mocks, getLanguagesMock])
  ])
  render(
    <MockedProvider link={link} cache={cache}>
      <SnackbarProvider>
        <JourneyProvider
          value={{ journey: defaultJourney, renderMode: 'admin' }}
        >
          <DialogHarness
            syncJourneyDetails={syncJourneyDetails}
            onDetailsRefresh={onDetailsRefresh}
          />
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

  afterEach(() => {
    vi.useRealTimers()
  })

  function pendingDetailsSave() {
    const details = getTitleDescLanguageUpdateMock({
      title: 'Changed title',
      description: defaultJourney.description,
      languageId: '529'
    })
    let complete: (() => void) | undefined
    const detailsLink = new ApolloLink((operation, forward) => {
      if (operation.operationName !== 'TitleDescLanguageUpdate')
        return forward(operation)
      return new Observable((observer) => {
        complete = () => {
          observer.next({
            data: {
              journeyUpdate: {
                ...details.result.data.journeyUpdate,
                updatedAt: null
              }
            }
          })
          observer.complete()
        }
      })
    })
    return {
      detailsLink,
      complete: async () => {
        expect(complete).toBeDefined()
        await act(async () => complete?.())
      }
    }
  }

  function pendingAiSave() {
    let complete: (() => void) | undefined
    const aiLink = new ApolloLink((operation, forward) => {
      if (operation.operationName !== 'JourneyAiEditingSet')
        return forward(operation)
      return new Observable((observer) => {
        complete = () => {
          observer.next({
            data: { journeyAiEditingSet: enabledAiState }
          })
          observer.complete()
        }
      })
    })
    return {
      aiLink,
      complete: async () => {
        expect(complete).toBeDefined()
        await act(async () => complete?.())
      }
    }
  }

  function expectDetailsDisabled(disabled: boolean) {
    for (const control of [
      screen.getByRole('textbox', { name: 'Title' }),
      screen.getByRole('textbox', { name: 'Description' }),
      screen.getByRole('combobox', { name: 'Language' })
    ]) {
      if (disabled) expect(control).toBeDisabled()
      else expect(control).toBeEnabled()
    }
  }

  it('refreshes pristine details before an AI-only save without writing metadata', async () => {
    const cache = new InMemoryCache()
    const write = renderAiEditingDialog(
      [
        aiQuery(),
        {
          request: aiMutation,
          result: { data: { journeyAiEditingSet: enabledAiState } }
        }
      ],
      { cache, syncJourneyDetails: true }
    )
    await screen.findByRole('switch')
    act(() => {
      cache.writeFragment({
        id: `Journey:${defaultJourney.id}`,
        fragment: journeyDetailsFragment,
        data: {
          ...defaultJourney,
          title: 'Another editor title',
          description: 'Another editor description',
          language: getTitleDescLanguageUpdateMock({
            title: '',
            description: null,
            languageId: '496'
          }).result.data.journeyUpdate.language
        }
      })
    })
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Another editor title'
      )
    )
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Another editor description'
    )
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue(
        'French'
      )
    )
    expect(hasUnsavedEditorDraft()).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Temporary title' }
    })
    expect(hasUnsavedEditorDraft()).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Another editor title' }
    })
    expect(hasUnsavedEditorDraft()).toBe(false)
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write.mock.calls).toEqual([['JourneyAiEditingSet']])
  })

  it('keeps a description draft across refresh and patches only that field', async () => {
    const cache = new InMemoryCache()
    const optimisticPatch = vi.spyOn(cache, 'modify')
    const details = getTitleDescLanguageUpdateMock({
      title: 'Another editor title',
      description: 'My description',
      languageId: '529'
    })
    const saveDetails = vi.fn(() => ({
      data: {
        journeyUpdate: { ...details.result.data.journeyUpdate, updatedAt: null }
      }
    }))
    const write = renderAiEditingDialog(
      [
        aiQuery(),
        {
          request: {
            ...details.request,
            variables: {
              id: defaultJourney.id,
              input: { description: 'My description' }
            }
          },
          result: saveDetails,
          delay: 80
        }
      ],
      { cache, syncJourneyDetails: true }
    )
    await screen.findByRole('switch')
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), {
      target: { value: 'My description' }
    })
    act(() => {
      cache.writeFragment({
        id: `Journey:${defaultJourney.id}`,
        fragment: journeyDetailsFragment,
        data: {
          ...defaultJourney,
          title: 'Another editor title',
          description: 'Another editor description'
        }
      })
    })
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Another editor title'
      )
    )
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'My description'
    )
    expect(hasUnsavedEditorDraft()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    expect(optimisticPatch).toHaveBeenCalledWith({
      id: `Journey:${defaultJourney.id}`,
      fields: { description: expect.any(Function) }
    })
    expect(cache.extract(true)[`Journey:${defaultJourney.id}`]).toMatchObject({
      title: 'Another editor title',
      description: 'My description'
    })
    await waitFor(() => expect(saveDetails).toHaveBeenCalledOnce())
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write.mock.calls).toEqual([['TitleDescLanguageUpdate']])
  })

  it.each([
    ['title', 'Title', 'Latest title'],
    ['description', 'Description', 'Latest description']
  ] as const)(
    'applies a deferred %s refresh when its draft clears',
    async (field, label, latestValue) => {
      const cache = new InMemoryCache()
      const onDetailsRefresh = vi.fn()
      const write = renderAiEditingDialog(
        [
          aiQuery(),
          {
            request: aiMutation,
            result: { data: { journeyAiEditingSet: enabledAiState } }
          }
        ],
        { cache, syncJourneyDetails: true, onDetailsRefresh }
      )
      await screen.findByRole('switch')
      const input = screen.getByRole('textbox', { name: label })
      fireEvent.change(input, { target: { value: 'My draft' } })
      for (const incomingValue of ['Earlier refresh', latestValue]) {
        act(() => {
          cache.writeFragment({
            id: `Journey:${defaultJourney.id}`,
            fragment: journeyDetailsFragment,
            data: { ...defaultJourney, [field]: incomingValue }
          })
        })
        await waitFor(() =>
          expect(onDetailsRefresh).toHaveBeenLastCalledWith(
            expect.objectContaining({ [field]: incomingValue })
          )
        )
        expect(input).toHaveValue('My draft')
        expect(hasUnsavedEditorDraft()).toBe(true)
      }

      fireEvent.change(input, { target: { value: defaultJourney[field] } })
      await waitFor(() => expect(input).toHaveValue(latestValue))
      expect(hasUnsavedEditorDraft()).toBe(false)
      fireEvent.click(screen.getByRole('switch'))
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      expect(write.mock.calls).toEqual([['JourneyAiEditingSet']])
    }
  )

  it('applies a deferred language refresh when its draft clears', async () => {
    const cache = new InMemoryCache()
    const onDetailsRefresh = vi.fn()
    const write = renderAiEditingDialog(
      [
        aiQuery(),
        {
          request: aiMutation,
          result: { data: { journeyAiEditingSet: enabledAiState } }
        }
      ],
      { cache, syncJourneyDetails: true, onDetailsRefresh }
    )
    await screen.findByRole('switch')
    const language = screen.getByRole('combobox', { name: 'Language' })
    fireEvent.focus(language)
    fireEvent.change(language, { target: { value: 'French' } })
    fireEvent.click(
      await screen.findByRole('option', { name: 'French Français' })
    )
    const incomingLanguage = {
      ...defaultJourney.language,
      id: '528',
      name: [{ __typename: 'LanguageName', value: 'Spanish', primary: true }]
    }
    act(() => {
      cache.writeFragment({
        id: `Journey:${defaultJourney.id}`,
        fragment: journeyDetailsFragment,
        data: { ...defaultJourney, language: incomingLanguage }
      })
    })
    await waitFor(() =>
      expect(onDetailsRefresh).toHaveBeenLastCalledWith(
        expect.objectContaining({ language: incomingLanguage })
      )
    )
    expect(language).toHaveValue('French')
    expect(hasUnsavedEditorDraft()).toBe(true)
    fireEvent.change(language, { target: { value: 'English' } })
    fireEvent.click(await screen.findByRole('option', { name: 'English' }))
    await waitFor(() => expect(language).toHaveValue('Spanish'))
    expect(hasUnsavedEditorDraft()).toBe(false)
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write.mock.calls).toEqual([['JourneyAiEditingSet']])
  })

  it.each([
    ['title', 'Title'],
    ['description', 'Description']
  ] as const)(
    'retires a deferred %s refresh after a confirmed metadata save and AI failure',
    async (field, label) => {
      const cache = new InMemoryCache()
      const onDetailsRefresh = vi.fn()
      const watch = cache.watch.bind(cache)
      let holdDetails = false
      vi.spyOn(cache, 'watch').mockImplementation((options) =>
        watch({
          ...options,
          callback: (diff, lastDiff) => {
            if (holdDetails && options.id === `Journey:${defaultJourney.id}`)
              return
            options.callback(diff, lastDiff)
          }
        })
      )
      const details = getTitleDescLanguageUpdateMock({
        title: defaultJourney.title,
        description: defaultJourney.description,
        languageId: defaultJourney.language.id
      })
      renderAiEditingDialog(
        [
          aiQuery(),
          {
            request: {
              ...details.request,
              variables: {
                id: defaultJourney.id,
                input: { [field]: 'My draft' }
              }
            },
            result: {
              data: {
                journeyUpdate: {
                  ...details.result.data.journeyUpdate,
                  [field]: 'My draft',
                  updatedAt: null
                }
              }
            }
          },
          { request: aiMutation, error: new Error('unavailable') }
        ],
        { cache, syncJourneyDetails: true, onDetailsRefresh }
      )
      fireEvent.click(await screen.findByRole('switch'))
      const input = screen.getByRole('textbox', { name: label })
      fireEvent.change(input, { target: { value: 'My draft' } })
      act(() => {
        cache.writeFragment({
          id: `Journey:${defaultJourney.id}`,
          fragment: journeyDetailsFragment,
          data: { ...defaultJourney, [field]: 'Another editor value' }
        })
      })
      await waitFor(() =>
        expect(onDetailsRefresh).toHaveBeenLastCalledWith(
          expect.objectContaining({ [field]: 'Another editor value' })
        )
      )
      expect(input).toHaveValue('My draft')
      holdDetails = true
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The setting could not be confirmed'
      )
      await waitFor(() => expectDetailsDisabled(false))
      expect(cache.extract()[`Journey:${defaultJourney.id}`]).toMatchObject({
        [field]: 'My draft'
      })
      expect(onDetailsRefresh).toHaveBeenLastCalledWith(
        expect.objectContaining({ [field]: 'Another editor value' })
      )
      expect(input).toHaveValue('My draft')
      await act(async () => {
        fireEvent.change(input, { target: { value: defaultJourney[field] } })
      })
      expect(input).toHaveValue(defaultJourney[field])
      expect(hasUnsavedEditorDraft()).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    }
  )

  it('keeps title validation across a description refresh and saves only the corrected title', async () => {
    const cache = new InMemoryCache()
    const details = getTitleDescLanguageUpdateMock({
      title: 'Corrected title',
      description: 'Another editor description',
      languageId: '529'
    })
    const saveDetails = vi.fn(() => ({
      data: {
        journeyUpdate: { ...details.result.data.journeyUpdate, updatedAt: null }
      }
    }))
    const write = renderAiEditingDialog(
      [
        aiQuery(),
        {
          request: {
            ...details.request,
            variables: {
              id: defaultJourney.id,
              input: { title: 'Corrected title' }
            }
          },
          result: saveDetails
        }
      ],
      { cache, syncJourneyDetails: true }
    )
    await screen.findByRole('switch')
    const title = screen.getByRole('textbox', { name: 'Title' })
    fireEvent.change(title, { target: { value: '' } })
    await screen.findByText('Required')
    expect(title).toBeInvalid()

    act(() => {
      cache.writeFragment({
        id: `Journey:${defaultJourney.id}`,
        fragment: journeyDetailsFragment,
        data: {
          ...defaultJourney,
          description: 'Another editor description'
        }
      })
    })
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
        'Another editor description'
      )
    )
    expect(title).toHaveValue('')
    expect(screen.getByText('Required')).toBeInTheDocument()
    expect(title).toBeInvalid()
    expect(hasUnsavedEditorDraft()).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    expect(write).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.change(title, { target: { value: 'Corrected title' } })
    await waitFor(() =>
      expect(screen.queryByText('Required')).not.toBeInTheDocument()
    )
    expect(title).toBeValid()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saveDetails).toHaveBeenCalledOnce())
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write.mock.calls).toEqual([['TitleDescLanguageUpdate']])
  })

  it('keeps all fields locked across optimistic details reinitialization and both writes', async () => {
    const details = pendingDetailsSave()
    const ai = pendingAiSave()
    const write = renderAiEditingDialog([aiQuery()], {
      syncJourneyDetails: true,
      detailsLink: ApolloLink.from([details.detailsLink, ai.aiLink])
    })
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Changed title' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('TitleDescLanguageUpdate')
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    )
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByRole('switch')).toBeDisabled()
    expectDetailsDisabled(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).not.toHaveBeenCalled()
    await details.complete()
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('JourneyAiEditingSet')
    )
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expectDetailsDisabled(true)
    expect(onClose).not.toHaveBeenCalled()
    await ai.complete()
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(write.mock.calls).toEqual([
      ['TitleDescLanguageUpdate'],
      ['JourneyAiEditingSet']
    ])
  })

  it('prevents details edits while an AI-only save is pending', async () => {
    const ai = pendingAiSave()
    const write = renderAiEditingDialog([aiQuery()], {
      detailsLink: ai.aiLink
    })
    const title = screen.getByRole('textbox', { name: 'Title' })
    const description = screen.getByRole('textbox', { name: 'Description' })
    expectDetailsDisabled(false)
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('JourneyAiEditingSet')
    )
    expectDetailsDisabled(true)
    await userEvent.type(title, 'Unsubmitted title')
    await userEvent.type(description, 'Unsubmitted description')
    expect(title).toHaveValue(defaultJourney.title)
    expect(description).toHaveValue(defaultJourney.description)
    expect(onClose).not.toHaveBeenCalled()
    expect(write.mock.calls).toEqual([['JourneyAiEditingSet']])
    await ai.complete()
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    fireEvent.click(
      await screen.findByRole('button', { name: 'Reopen details' })
    )
    expectDetailsDisabled(false)
  })

  it('does not let a pending details save apply or close an externally reopened dialog draft', async () => {
    const details = pendingDetailsSave()
    const saveAi = vi.fn(() => ({
      data: { journeyAiEditingSet: enabledAiState }
    }))
    const write = renderAiEditingDialog(
      [aiQuery(), { request: aiMutation, result: saveAi }],
      { syncJourneyDetails: true, detailsLink: details.detailsLink }
    )
    await screen.findByRole('switch')
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Changed title' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('TitleDescLanguageUpdate')
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Hide details externally',
        hidden: true
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reopen details' }))
    const control = await screen.findByRole('switch')
    await waitFor(() => expect(control).toBeEnabled())
    fireEvent.click(control)
    expect(control).toBeChecked()
    await details.complete()
    expect(onClose).not.toHaveBeenCalled()
    expect(saveAi).not.toHaveBeenCalled()
    expect(write.mock.calls).toEqual([['TitleDescLanguageUpdate']])
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByRole('switch')).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saveAi).toHaveBeenCalledOnce())
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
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

  it.each(['retry', 'cancel', 'revert'] as const)(
    'preserves details after optimistic rollback until %s',
    async (action) => {
      const details = getTitleDescLanguageUpdateMock({
        title: 'Changed title',
        description: 'Changed description',
        languageId: '529'
      })
      let failDetails: (() => void) | undefined
      const detailsLink = new ApolloLink((operation, forward) => {
        if (
          operation.operationName !== 'TitleDescLanguageUpdate' ||
          failDetails
        )
          return forward(operation)
        return new Observable((observer) => {
          failDetails = () => observer.error(new Error('details unavailable'))
        })
      })
      const saveDetails = vi.fn(() => ({
        data: {
          journeyUpdate: {
            ...details.result.data.journeyUpdate,
            updatedAt: null
          }
        }
      }))
      const saveAi = vi.fn(() => ({
        data: { journeyAiEditingSet: enabledAiState }
      }))
      const write = renderAiEditingDialog(
        [
          aiQuery(),
          {
            request: {
              ...details.request,
              variables: {
                id: defaultJourney.id,
                input: {
                  title: 'Changed title',
                  description: 'Changed description'
                }
              }
            },
            result: saveDetails
          },
          { request: aiMutation, result: saveAi }
        ],
        { syncJourneyDetails: true, detailsLink }
      )
      fireEvent.click(await screen.findByRole('switch'))
      fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
        target: { value: 'Changed title' }
      })
      fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), {
        target: { value: 'Changed description' }
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(failDetails).toBeDefined())
      expectDetailsDisabled(true)
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Changed title'
      )
      await act(async () => failDetails?.())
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
      expectDetailsDisabled(false)
      expect(screen.getByRole('switch')).toBeChecked()
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Changed title'
      )
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
        'Changed description'
      )
      expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue(
        'English'
      )
      if (action === 'revert') {
        fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
          target: { value: defaultJourney.title }
        })
        fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), {
          target: { value: defaultJourney.description }
        })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
        expect(saveDetails).not.toHaveBeenCalled()
        expect(saveAi).toHaveBeenCalledOnce()
        expect(write.mock.calls).toEqual([
          ['TitleDescLanguageUpdate'],
          ['JourneyAiEditingSet']
        ])
        return
      }
      if (action === 'cancel') {
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        await waitFor(() =>
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        )
        fireEvent.click(screen.getByRole('button', { name: 'Reopen details' }))
        expect(await screen.findByRole('switch')).not.toBeChecked()
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
          defaultJourney.title
        )
        expect(
          screen.getByRole('textbox', { name: 'Description' })
        ).toHaveValue(defaultJourney.description)
        expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue(
          'English'
        )
        expect(write.mock.calls).toEqual([['TitleDescLanguageUpdate']])
        return
      }
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      expect(saveDetails).toHaveBeenCalledOnce()
      expect(saveAi).toHaveBeenCalledOnce()
      expect(write.mock.calls).toEqual([
        ['TitleDescLanguageUpdate'],
        ['TitleDescLanguageUpdate'],
        ['JourneyAiEditingSet']
      ])
    }
  )

  describe.each(['before AI failure', 'after revert', 'during retry'] as const)(
    'when Details notifications arrive %s',
    (notificationOrder) => {
      it.each(
        (
          [
            ['title', 'Title', 'Changed title'],
            ['description', 'Description', 'Changed description']
          ] as const
        ).flatMap(([field, label, changedValue]) =>
          (['success', 'failure', 'failure after newer refresh'] as const)
            .filter(
              (retryOutcome) =>
                notificationOrder === 'during retry' ||
                retryOutcome === 'success'
            )
            .map((retryOutcome) => ({
              field,
              label,
              changedValue,
              retryOutcome
            }))
        )
      )(
        'keeps an intentional $field revert after partial saving with retry outcome $retryOutcome',
        async ({ field, label, changedValue, retryOutcome }) => {
          const cache = new InMemoryCache()
          const onDetailsRefresh = vi.fn()
          const watch = cache.watch.bind(cache)
          let holdDetails = true
          let deliverDetails: (() => void) | undefined
          vi.spyOn(cache, 'watch').mockImplementation((options) =>
            watch({
              ...options,
              callback: (diff, lastDiff) => {
                if (
                  holdDetails &&
                  options.id === `Journey:${defaultJourney.id}`
                ) {
                  deliverDetails = () => options.callback(diff, lastDiff)
                  return
                }
                options.callback(diff, lastDiff)
              }
            })
          )
          async function releaseDetails(notification = deliverDetails) {
            holdDetails = false
            expect(notification).toBeDefined()
            await act(async () => notification?.())
          }
          const details = getTitleDescLanguageUpdateMock({
            title: defaultJourney.title,
            description: defaultJourney.description,
            languageId: defaultJourney.language.id
          })
          const saveDetails = vi.fn(() => ({
            data: {
              journeyUpdate: {
                ...details.result.data.journeyUpdate,
                [field]: changedValue,
                updatedAt: null
              }
            }
          }))
          const revertDetails = vi.fn(() => ({
            data: {
              journeyUpdate: {
                ...details.result.data.journeyUpdate,
                updatedAt: null
              }
            }
          }))
          const retryAi = vi.fn(() => ({
            data: { journeyAiEditingSet: enabledAiState }
          }))
          const mutations = vi.fn()
          const completeDetails: Array<() => void> = []
          let failAi: (() => void) | undefined
          let failRetryAi: (() => void) | undefined
          const detailsLink = new ApolloLink((operation, forward) => {
            if (operation.operationType === 'mutation') {
              mutations(operation.operationName, operation.variables)
            }
            if (operation.operationName === 'TitleDescLanguageUpdate') {
              const result = [saveDetails, revertDetails][
                completeDetails.length
              ]
              return new Observable((observer) => {
                completeDetails.push(() => {
                  observer.next(result())
                  observer.complete()
                })
              })
            }
            if (operation.operationName === 'JourneyAiEditingSet' && !failAi) {
              return new Observable((observer) => {
                failAi = () => observer.error(new Error('unavailable'))
              })
            }
            if (
              operation.operationName === 'JourneyAiEditingSet' &&
              retryOutcome !== 'success' &&
              !failRetryAi
            ) {
              return new Observable((observer) => {
                failRetryAi = () =>
                  observer.error(new Error('unavailable again'))
              })
            }
            return forward(operation)
          })
          const write = renderAiEditingDialog(
            [aiQuery(), { request: aiMutation, result: retryAi }],
            { syncJourneyDetails: true, cache, onDetailsRefresh, detailsLink }
          )
          fireEvent.click(await screen.findByRole('switch'))
          fireEvent.change(screen.getByRole('textbox', { name: label }), {
            target: { value: changedValue }
          })
          fireEvent.click(screen.getByRole('button', { name: 'Save' }))
          await waitFor(() => expect(completeDetails).toHaveLength(1))
          expectDetailsDisabled(true)
          await act(async () => completeDetails[0]())
          await waitFor(() => expect(failAi).toBeDefined())
          expectDetailsDisabled(true)
          expect(cache.extract()[`Journey:${defaultJourney.id}`]).toMatchObject(
            {
              [field]: changedValue
            }
          )
          expect(write.mock.calls).toEqual([
            ['TitleDescLanguageUpdate'],
            ['JourneyAiEditingSet']
          ])
          const deliverFirstSavedDetails = deliverDetails
          if (notificationOrder === 'before AI failure') {
            await releaseDetails()
            await waitFor(() =>
              expect(onDetailsRefresh).toHaveBeenLastCalledWith(
                expect.objectContaining({ [field]: changedValue })
              )
            )
          }
          await act(async () => failAi?.())
          expect(await screen.findByRole('alert')).toHaveTextContent(
            'The setting could not be confirmed'
          )
          await waitFor(() => expectDetailsDisabled(false))
          expect(onClose).not.toHaveBeenCalled()
          expect(saveDetails).toHaveBeenCalledOnce()
          expect(screen.getByRole('textbox', { name: label })).toHaveValue(
            changedValue
          )
          fireEvent.change(screen.getByRole('textbox', { name: label }), {
            target: { value: defaultJourney[field] }
          })
          if (notificationOrder === 'after revert') {
            await releaseDetails()
            await waitFor(() =>
              expect(onDetailsRefresh).toHaveBeenLastCalledWith(
                expect.objectContaining({ [field]: changedValue })
              )
            )
          }
          expect(screen.getByRole('textbox', { name: label })).toHaveValue(
            defaultJourney[field]
          )
          fireEvent.click(screen.getByRole('button', { name: 'Save' }))
          await waitFor(() => expect(completeDetails).toHaveLength(2))
          expectDetailsDisabled(true)
          if (notificationOrder === 'during retry') {
            await releaseDetails(deliverFirstSavedDetails)
            await waitFor(() =>
              expect(onDetailsRefresh).toHaveBeenLastCalledWith(
                expect.objectContaining({ [field]: changedValue })
              )
            )
          }
          holdDetails = retryOutcome !== 'success'
          await act(async () => completeDetails[1]())
          if (retryOutcome !== 'success') {
            await waitFor(() => expect(failRetryAi).toBeDefined())
            expectDetailsDisabled(true)
            expect(
              cache.extract()[`Journey:${defaultJourney.id}`]
            ).toMatchObject({
              [field]: defaultJourney[field]
            })
            expect(onDetailsRefresh).toHaveBeenLastCalledWith(
              expect.objectContaining({ [field]: changedValue })
            )
            if (retryOutcome === 'failure after newer refresh') {
              act(() => {
                cache.modify({
                  id: `Journey:${defaultJourney.id}`,
                  fields: { [field]: () => 'Newer editor value' }
                })
              })
              await releaseDetails()
              await waitFor(() =>
                expect(onDetailsRefresh).toHaveBeenLastCalledWith(
                  expect.objectContaining({ [field]: 'Newer editor value' })
                )
              )
            }
            await act(async () => failRetryAi?.())
            expect(await screen.findByRole('alert')).toHaveTextContent(
              'The setting could not be confirmed'
            )
            await waitFor(() => expectDetailsDisabled(false))
            expect(onClose).not.toHaveBeenCalled()
            expect(screen.getByRole('textbox', { name: label })).toHaveValue(
              retryOutcome === 'failure after newer refresh'
                ? 'Newer editor value'
                : defaultJourney[field]
            )
            fireEvent.click(screen.getByRole('button', { name: 'Save' }))
          }
          await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
          expect(revertDetails).toHaveBeenCalledOnce()
          expect(retryAi).toHaveBeenCalledOnce()
          expect(cache.extract()[`Journey:${defaultJourney.id}`]).toMatchObject(
            {
              [field]:
                retryOutcome === 'failure after newer refresh'
                  ? 'Newer editor value'
                  : defaultJourney[field]
            }
          )
          expect(write.mock.calls).toEqual([
            ['TitleDescLanguageUpdate'],
            ['JourneyAiEditingSet'],
            ['TitleDescLanguageUpdate'],
            ['JourneyAiEditingSet'],
            ...(retryOutcome !== 'success' ? [['JourneyAiEditingSet']] : [])
          ])
          expect(mutations.mock.calls).toEqual([
            [
              'TitleDescLanguageUpdate',
              {
                id: defaultJourney.id,
                input: { [field]: changedValue }
              }
            ],
            ['JourneyAiEditingSet', aiMutation.variables],
            [
              'TitleDescLanguageUpdate',
              {
                id: defaultJourney.id,
                input: { [field]: defaultJourney[field] }
              }
            ],
            ['JourneyAiEditingSet', aiMutation.variables],
            ...(retryOutcome !== 'success'
              ? [['JourneyAiEditingSet', aiMutation.variables]]
              : [])
          ])
        }
      )
    }
  )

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
        request: {
          ...details.request,
          variables: {
            id: defaultJourney.id,
            input: { title: 'Changed title' }
          }
        },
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

  it('saves only metadata after a reverted AI toggle and another editor enables AI', async () => {
    vi.useFakeTimers()
    let savedState = aiState
    const details = getTitleDescLanguageUpdateMock({
      title: 'My title',
      description: defaultJourney.description,
      languageId: defaultJourney.language.id
    })
    const write = renderAiEditingDialog([
      {
        ...aiQuery(),
        result: () => ({ data: { journeyAiEditing: savedState } })
      },
      {
        request: {
          ...details.request,
          variables: { id: defaultJourney.id, input: { title: 'My title' } }
        },
        result: {
          data: {
            journeyUpdate: {
              ...details.result.data.journeyUpdate,
              updatedAt: null
            }
          }
        },
        delay: 0
      }
    ])
    await act(async () => vi.advanceTimersByTimeAsync(50))
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(screen.getByRole('switch'))
    expect(hasUnsavedEditorDraft()).toBe(false)
    savedState = enabledAiState
    await act(async () => vi.advanceTimersByTimeAsync(3001))
    expect(screen.getByRole('switch')).toBeChecked()
    expect(hasUnsavedEditorDraft()).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'My title' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await act(async () => vi.advanceTimersByTimeAsync(100))
    expect(onClose).toHaveBeenCalledOnce()
    expect(write.mock.calls).toEqual([['TitleDescLanguageUpdate']])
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
    expectDetailsDisabled(false)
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

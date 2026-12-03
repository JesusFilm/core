import { InMemoryCache } from '@apollo/client'
import { useQuery } from '@apollo/client/react'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { SnackbarProvider } from 'notistack'
import { ReactElement, useState } from 'react'

import { TreeBlock } from '@core/journeys/ui/block'
import { useCommand } from '@core/journeys/ui/CommandProvider'
import {
  ActiveContent,
  ActiveSlide,
  EditorProvider,
  useEditor
} from '@core/journeys/ui/EditorProvider'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'
import { transformer } from '@core/journeys/ui/transformer'

import { GetAdminJourney } from '../../../../../__generated__/GetAdminJourney'
import { getMutationActivity } from '../../../../libs/apolloClient'
import { cache as createCache } from '../../../../libs/apolloClient/cache'
import {
  GET_ADMIN_JOURNEY,
  useAdminJourneyQuery
} from '../../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'
import { TextFieldForm } from '../../../TextFieldForm'
import { ThemeProvider } from '../../../ThemeProvider'
import { GET_STEP_BLOCKS_WITH_POSITION } from '../../Slider/JourneyFlow/JourneyFlow'

import { RefreshJourney } from './RefreshJourney'

vi.mock('../../../../libs/apolloClient', () => ({
  getMutationActivity: vi.fn(() => ({ pending: 0, revision: 0 }))
}))

const initialJourney: GetAdminJourney['journey'] = {
  ...defaultJourney,
  template: false,
  blocks: [
    {
      __typename: 'StepBlock',
      id: 'step-a',
      parentBlockId: null,
      parentOrder: 0,
      locked: false,
      nextBlockId: null,
      slug: null
    },
    {
      __typename: 'CardBlock',
      id: 'card-a',
      parentBlockId: 'step-a',
      parentOrder: 0,
      backgroundColor: null,
      coverBlockId: null,
      themeMode: null,
      themeName: null,
      fullscreen: false,
      backdropBlur: null,
      eventLabel: null,
      showAssistant: null,
      expandChatByDefault: null
    },
    {
      __typename: 'TypographyBlock',
      id: 'heading-a',
      parentBlockId: 'card-a',
      parentOrder: 0,
      content: 'Original heading',
      variant: null,
      color: null,
      align: null,
      settings: { __typename: 'TypographyBlockSettings', color: null }
    }
  ]
}
const freshJourney: GetAdminJourney['journey'] = {
  ...initialJourney,
  blocks: [
    ...initialJourney.blocks!.map((block) => {
      if (block.__typename === 'TypographyBlock')
        return { ...block, content: 'MCP heading' }
      if (block.__typename === 'StepBlock')
        return { ...block, nextBlockId: 'step-b' }
      return block
    }),
    { ...initialJourney.blocks![0], id: 'step-b', parentOrder: 1 },
    { ...initialJourney.blocks![1], id: 'card-b', parentBlockId: 'step-b' }
  ]
}

function EditorView(): ReactElement {
  const { state } = useEditor()
  const { add, undo, state: commands } = useCommand()
  return (
    <>
      <Typography data-testid="selection">
        {state.selectedStep?.id} {state.selectedBlock?.id} {state.activeSlide}{' '}
        {state.activeContent}
      </Typography>
      <Typography data-testid="graph">{JSON.stringify(state.steps)}</Typography>
      <Button
        onClick={() =>
          add({
            parameters: { execute: undefined, undo: undefined },
            execute: vi.fn()
          })
        }
      >
        Local command
      </Button>
      <Button disabled={commands.undo == null} onClick={undo}>
        Undo
      </Button>
      <TextFieldForm
        id="pending-input"
        label="Local input"
        initialValue="Saved"
        onSubmit={vi.fn()}
      />
    </>
  )
}

function ConnectedEditor({
  watchPositions = false
}: {
  watchPositions?: boolean
}): ReactElement {
  const { loading: positionsLoading } = useQuery(
    GET_STEP_BLOCKS_WITH_POSITION,
    { variables: { journeyIds: [defaultJourney.id] }, skip: !watchPositions }
  )
  const { data, refresh, accessDenied } = useAdminJourneyQuery(
    defaultJourney.id
  )
  const [refreshing, setRefreshing] = useState(false)
  if (accessDenied) return <Typography>Request access</Typography>
  const steps = transformer(data?.journey?.blocks ?? []) as Array<
    TreeBlock<
      Extract<
        NonNullable<GetAdminJourney['journey']['blocks']>[number],
        { __typename: 'StepBlock' }
      >
    >
  >
  return (
    <EditorProvider
      initialState={{
        steps,
        selectedStep: steps[0],
        activeSlide: ActiveSlide.Content,
        activeContent: ActiveContent.Canvas
      }}
    >
      <Box aria-busy={refreshing}>
        <Typography data-testid="positions-status">
          {positionsLoading ? 'loading' : 'ready'}
        </Typography>
        <RefreshJourney
          onRefresh={refresh}
          onRefreshingChange={setRefreshing}
        />
        <EditorView />
      </Box>
    </EditorProvider>
  )
}

function journeyMock(
  journey = freshJourney
): MockLink.MockedResponse<GetAdminJourney> {
  return {
    request: { query: GET_ADMIN_JOURNEY, variables: { id: defaultJourney.id } },
    result: { data: { journey } },
    delay: 10
  }
}
function positionsMock(): MockLink.MockedResponse {
  return {
    request: {
      query: GET_STEP_BLOCKS_WITH_POSITION,
      variables: { journeyIds: [defaultJourney.id] }
    },
    result: {
      data: {
        blocks: [
          { __typename: 'StepBlock', id: 'step-a', x: 30, y: 40 },
          { __typename: 'StepBlock', id: 'step-b', x: 80, y: 90 }
        ]
      }
    },
    delay: 20
  }
}
function setup(
  mocks: MockLink.MockedResponse[] = [journeyMock(), positionsMock()],
  cache: InMemoryCache = createCache(),
  watchPositions = false
): InMemoryCache {
  cache.writeQuery({
    query: GET_ADMIN_JOURNEY,
    variables: { id: defaultJourney.id },
    data: { journey: initialJourney }
  })
  render(
    <MockedProvider cache={cache} mocks={mocks}>
      <SnackbarProvider>
        <ThemeProvider>
          <ConnectedEditor watchPositions={watchPositions} />
        </ThemeProvider>
      </SnackbarProvider>
    </MockedProvider>
  )
  return cache
}

describe('RefreshJourney', () => {
  beforeEach(() => {
    vi.mocked(getMutationActivity).mockReturnValue({ pending: 0, revision: 0 })
  })

  it('replaces cached content and links after a fresh read, retaining the selected Card and editor view', async () => {
    const cache = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(
      screen.getByRole('progressbar', { name: 'Refreshing journey' })
    ).toBeInTheDocument()
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(screen.getByTestId('graph')).toHaveTextContent('step-b')
    expect(screen.getByTestId('graph')).toHaveTextContent(
      '"nextBlockId":"step-b"'
    )
    expect(screen.getByTestId('selection')).toHaveTextContent(
      'step-a step-a 1 canvas'
    )
    expect(
      cache.readQuery({
        query: GET_STEP_BLOCKS_WITH_POSITION,
        variables: { journeyIds: [defaultJourney.id] }
      })
    ).toMatchObject({
      blocks: [
        { id: 'step-a', x: 30 },
        { id: 'step-b', x: 80 }
      ]
    })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('selects an existing Card when the selected Card was removed, preserving the editor view', async () => {
    setup([
      journeyMock({
        ...freshJourney,
        blocks: freshJourney.blocks!.filter(({ id }) =>
          ['step-b', 'card-b'].includes(id)
        )
      }),
      positionsMock()
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    await waitFor(() =>
      expect(screen.getByTestId('selection')).toHaveTextContent(
        'step-b step-b 1 canvas'
      )
    )
  })

  it('blocks an in-flight save before sending a fresh read', async () => {
    setup([])
    vi.mocked(getMutationActivity).mockReturnValue({ pending: 1, revision: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(
      await screen.findByText(
        'Finish editing and wait for your changes to save before refreshing.'
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
  })

  it('protects unsaved input even after it loses focus', async () => {
    setup([])
    fireEvent.change(screen.getByRole('textbox', { name: 'Local input' }), {
      target: { value: 'Unsubmitted' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(
      await screen.findByText(
        'Finish editing and wait for your changes to save before refreshing.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveValue('Unsubmitted')
  })

  it('keeps the last view and undo history when a read fails, and supports retry', async () => {
    const failed = journeyMock()
    failed.error = new Error('offline')
    delete failed.result
    setup([failed, positionsMock(), journeyMock(), positionsMock()])
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    fireEvent.click(retry)
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
  })

  it('does not apply an older response if a local write started and finished during refresh', async () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    vi.mocked(getMutationActivity).mockReturnValue({ pending: 0, revision: 1 })
    await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
  })

  it('preserves content if the position read fails after the journey read succeeds', async () => {
    const failedPositions = positionsMock()
    failedPositions.error = new Error('offline')
    delete failedPositions.result
    setup([journeyMock(), failedPositions])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
  })

  it('uses access-denied handling when fresh authorization is refused', async () => {
    const denied = journeyMock()
    denied.result = {
      errors: [new GraphQLError('user is not allowed to view journey')]
    }
    setup([denied, positionsMock()])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(await screen.findByText('Request access')).toBeInTheDocument()
    expect(screen.queryByTestId('graph')).not.toBeInTheDocument()
  })

  it('still removes the protected view if authorization fails after the position request fails', async () => {
    const denied = journeyMock()
    denied.delay = 30
    denied.result = {
      errors: [new GraphQLError('user is not allowed to view journey')]
    }
    const positions = positionsMock()
    positions.delay = 1
    positions.error = new Error('offline')
    delete positions.result
    setup([denied, positions])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(await screen.findByText('Request access')).toBeInTheDocument()
  })

  it('handles an empty authorized journey without retaining deleted Cards', async () => {
    setup([journeyMock({ ...freshJourney, blocks: [] }), positionsMock()])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent(/^\[\]$/)
    )
    expect(screen.getByTestId('selection')).toHaveTextContent('1 canvas')
    expect(screen.getByTestId('selection')).not.toHaveTextContent('step-a')
  })

  it('asks the creator to finish a focused field before refreshing', async () => {
    setup([])
    screen.getByRole('textbox').focus()
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Refresh journey' }))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(
      await screen.findByText(
        'Finish editing and wait for your changes to save before refreshing.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('protects focused Canvas input inside a frame portal', async () => {
    setup([])
    render(<Box component="iframe" title="Canvas" />)
    const frame = screen.getByTitle<HTMLIFrameElement>('Canvas')
    const input = frame.contentDocument!.createElement('input')
    frame.contentDocument!.body.append(input)
    input.focus()
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Refresh journey' }))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    expect(
      await screen.findByText(
        'Finish editing and wait for your changes to save before refreshing.'
      )
    ).toBeInTheDocument()
    expect(frame.contentDocument!.activeElement).toBe(input)
  })

  it('waits for an older flow-position read before replacing its cache entry', async () => {
    const olderPositions = positionsMock()
    olderPositions.delay = 100
    olderPositions.result = {
      data: { blocks: [{ __typename: 'StepBlock', id: 'step-a', x: 1, y: 2 }] }
    }
    const cache = setup(
      [olderPositions, journeyMock(), positionsMock()],
      createCache(),
      true
    )
    fireEvent.click(screen.getByRole('button', { name: 'Refresh journey' }))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
    await waitFor(() =>
      expect(screen.getByTestId('positions-status')).toHaveTextContent('ready')
    )
    fireEvent.click(retry)
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(
      cache.readQuery({
        query: GET_STEP_BLOCKS_WITH_POSITION,
        variables: { journeyIds: [defaultJourney.id] }
      })
    ).toMatchObject({
      blocks: [
        { id: 'step-a', x: 30 },
        { id: 'step-b', x: 80 }
      ]
    })
  })
})

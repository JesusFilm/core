import { ReadableStream } from 'node:stream/web'
import { TextEncoder } from 'node:util'

import { ApolloClient, ApolloLink } from '@apollo/client'
import { CombinedGraphQLErrors } from '@apollo/client/errors'
import { ApolloProvider } from '@apollo/client/react'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { GraphQLError } from 'graphql'
import { ComponentProps, ReactElement, memo, useMemo } from 'react'
import { Observable, Observer } from 'rxjs'

import { TreeBlock } from '@core/journeys/ui/block'
import { useCommand } from '@core/journeys/ui/CommandProvider'
import {
  ActiveContent,
  ActiveSlide,
  EditorProvider,
  useEditor
} from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { RadioOption } from '@core/journeys/ui/RadioOption'
import { defaultJourney } from '@core/journeys/ui/TemplateView/data'
import { transformer } from '@core/journeys/ui/transformer'
import { JOURNEY_DUPLICATE } from '@core/journeys/ui/useJourneyDuplicateMutation'
import { UPDATE_LAST_ACTIVE_TEAM_ID } from '@core/journeys/ui/useUpdateLastActiveTeamIdMutation'

import { GetAdminJourney } from '../../../__generated__/GetAdminJourney'
import {
  TeamUpdate,
  TeamUpdateVariables
} from '../../../__generated__/TeamUpdate'
import {
  campaign,
  eurEnglish,
  eurFrench
} from '../../components/CampaignEditor/data'
import {
  AppliedJourneyUpdate,
  JourneyUpdateContext
} from '../../components/Editor/JourneyUpdateContext'
import { InlineEditWrapper } from '../../components/Editor/Slider/Content/Canvas/InlineEditWrapper/InlineEditWrapper'
import { TYPOGRAPHY_BLOCK_UPDATE_CONTENT } from '../../components/Editor/Slider/Content/Canvas/InlineEditWrapper/TypographyEdit/TypographyEdit'
import { JOURNEY_CHAT_BUTTON_REMOVE } from '../../components/Editor/Slider/Settings/CanvasDetails/JourneyAppearance/Chat/ChatOption/Summary/Summary'
import { DELETE_HOST } from '../../components/Editor/Slider/Settings/CanvasDetails/JourneyAppearance/Host/HostForm/HostForm'
import {
  BackgroundColor,
  CARD_BLOCK_BACKDROP_BLUR_UPDATE
} from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Card/BackgroundColor/BackgroundColor'
import { ColorOpacityField } from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Card/BackgroundColor/ColorOpacityField/ColorOpacityField'
import { DebouncedHexColorPicker } from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Card/BackgroundColor/DebouncedHexColorPicker'
import {
  BackgroundMediaImage,
  COVER_IMAGE_BLOCK_UPDATE
} from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Card/BackgroundMedia/Image/BackgroundMediaImage'
import {
  MULTISELECT_BLOCK_UPDATE,
  Multiselect
} from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Multiselect/Multiselect'
import { Spacer } from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Spacer/Spacer'
import { SPACER_SPACING_UPDATE } from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Spacer/Spacing/Spacing'
import { JOURNEY_FONTS_UPDATE } from '../../components/Editor/Slider/Settings/CanvasDetails/Properties/blocks/Typography/ThemeBuilderDialog/ThemeBuilderDialog'
import { DescriptionEdit } from '../../components/Editor/Slider/Settings/SocialDetails/DescriptionEdit/DescriptionEdit'
import { TitleEdit } from '../../components/Editor/Slider/Settings/SocialDetails/TitleEdit/TitleEdit'
import { QR_CODE_CREATE } from '../../components/Editor/Toolbar/Items/ShareItem/QrCodeDialog/QrCodeDialog'
import { PUBLISH_DRAFT_JOURNEY } from '../../components/Editor/Toolbar/PublishButton/PublishButton'
import {
  CREATE_JOURNEY_COLLECTION,
  UPDATE_JOURNEY_COLLECTION
} from '../../components/Team/CustomDomainDialog/DefaultJourneyForm/DefaultJourneyForm'
import { CREATE_CUSTOM_DOMAIN } from '../../components/Team/CustomDomainDialog/DomainNameForm/DomainNameForm'
import { TEAM_UPDATE } from '../../components/Team/TeamUpdateDialog/TeamUpdateDialog'
import { USER_TEAM_INVITE_CREATE } from '../../components/Team/UserTeamInviteForm/UserTeamInviteForm'
import { TextFieldForm } from '../../components/TextFieldForm'
import { ThemeProvider } from '../../components/ThemeProvider'
import { beginMutationActivityRead, getMutationActivity } from '../apolloClient'
import { getEditorSnapshotLink } from '../apolloClient/apolloClient'
import { cache as createCache } from '../apolloClient/cache'
import { DebounceLink } from '../apolloClient/DebounceLink'
import {
  EditorSnapshotLink,
  editorDispatchLink
} from '../apolloClient/EditorSnapshotLink'
import { MutationActivityLink } from '../apolloClient/MutationActivityLink/MutationActivityLink'
import { MutationQueueLink } from '../apolloClient/MutationQueueLink'
import { CAMPAIGN_CREATE } from '../useCampaignCreateMutation'
import { CAMPAIGN_REGION_LANGUAGE_SNAPSHOT_REFRESH } from '../useCampaignRegionLanguageSnapshotRefreshMutation'
import { CAMPAIGN_REGION_LANGUAGE_UPDATE } from '../useCampaignRegionLanguageUpdateMutation'
import { CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_FILE } from '../useCloudflareTeamUploadByFileMutation/useCloudflareTeamUploadByFileMutation'
import { CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_URL } from '../useCloudflareTeamUploadByUrlMutation/useCloudflareTeamUploadByUrlMutation'
import { CREATE_HOST } from '../useHostCreateMutation/useHostCreateMutation'
import { useHostUpdateMutation } from '../useHostUpdateMutation/useHostUpdateMutation'
import { CREATE_JOURNEY } from '../useJourneyCreateMutation/useJourneyCreateMutation'
import { UPDATE_JOURNEY_HOST } from '../useUpdateJourneyHostMutation/useUpdateJourneyHostMutation'

import { cancelEditorDrafts, hasUnsavedEditorDraft } from './editorSnapshot'
import {
  ADMIN_JOURNEY_UPDATE,
  GET_ADMIN_JOURNEY,
  GET_STEP_BLOCKS_WITH_POSITION,
  JourneyUpdateNotice,
  useAdminJourneyQuery
} from './useAdminJourneyQuery'

vi.mock('react-colorful', () => ({
  HexColorPicker: ({
    color,
    onChange,
    ...props
  }: ComponentProps<typeof DebouncedHexColorPicker>) => (
    <Button component="div" {...props} onClick={() => onChange?.('#123456')}>
      {color}
    </Button>
  ),
  HexAlphaColorPicker: ({
    color,
    onChange,
    ...props
  }: ComponentProps<typeof DebouncedHexColorPicker>) => (
    <Button component="div" {...props} onClick={() => onChange?.('#12345678')}>
      {color}
    </Button>
  )
}))

vi.mock('../apolloClient', () => ({
  beginMutationActivityRead: vi.fn(() => ({ release: () => undefined })),
  getMutationActivity: vi.fn(() => ({ pending: 0, revision: 0, settled: 0 }))
}))
vi.mock('../apolloClient/apolloClient', () => ({
  getEditorSnapshotLink: vi.fn()
}))

beforeEach(() => {
  vi.mocked(beginMutationActivityRead).mockReturnValue({
    release: () => undefined
  })
})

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

function pollJourney(label: string): GetAdminJourney['journey'] {
  return {
    ...initialJourney,
    blocks: [
      ...initialJourney.blocks!,
      {
        __typename: 'RadioQuestionBlock',
        id: 'poll',
        parentBlockId: 'card-a',
        parentOrder: 1,
        gridView: false
      },
      {
        __typename: 'RadioOptionBlock',
        id: 'option',
        parentBlockId: 'poll',
        parentOrder: 0,
        label,
        action: null,
        pollOptionImageBlockId: null,
        eventLabel: null
      }
    ]
  }
}

function multiselectJourney(
  journey: GetAdminJourney['journey'],
  min: number | null,
  max: number | null
): GetAdminJourney['journey'] {
  return {
    ...journey,
    blocks: [
      ...journey.blocks!,
      {
        __typename: 'MultiselectBlock',
        id: 'multiselect',
        parentBlockId: 'card-a',
        parentOrder: 1,
        min,
        max
      },
      ...[0, 1, 2].map((index) => ({
        __typename: 'MultiselectOptionBlock' as const,
        id: 'multiselect-option-' + index,
        parentBlockId: 'multiselect',
        parentOrder: index,
        label: 'Option ' + index
      }))
    ]
  }
}

function withCardColor(
  journey: GetAdminJourney['journey'],
  color = '#FFFFFF80'
): GetAdminJourney['journey'] {
  return {
    ...journey,
    blocks:
      journey.blocks?.map((block) =>
        block.__typename === 'CardBlock'
          ? { ...block, backgroundColor: color }
          : block
      ) ?? null
  }
}

function withCardBlur(
  journey: GetAdminJourney['journey'],
  blur: number | null = 20
): GetAdminJourney['journey'] {
  return {
    ...journey,
    blocks:
      journey.blocks?.map((block) =>
        block.__typename === 'CardBlock'
          ? { ...block, fullscreen: true, backdropBlur: blur }
          : block
      ) ?? null
  }
}

function withSliderBlock(
  journey: GetAdminJourney['journey'],
  control: 'Spacer Height' | 'Image Zoom',
  value = 100
): GetAdminJourney['journey'] {
  return {
    ...journey,
    blocks: [
      ...journey.blocks!.map((block) =>
        block.__typename === 'CardBlock' && control === 'Image Zoom'
          ? { ...block, coverBlockId: 'image' }
          : block
      ),
      control === 'Spacer Height'
        ? {
            __typename: 'SpacerBlock',
            id: 'spacer',
            parentBlockId: 'card-a',
            parentOrder: 1,
            spacing: value
          }
        : {
            __typename: 'ImageBlock',
            id: 'image',
            parentBlockId: 'card-a',
            parentOrder: null,
            src: 'https://example.com/image.jpg',
            alt: 'Background',
            width: 1920,
            height: 1080,
            blurhash: '',
            scale: value,
            focalLeft: 50,
            focalTop: 50,
            customizable: null
          }
    ]
  }
}

function startSliderDrag(slider: Element, clientX: number): void {
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    right: 100,
    top: 0,
    bottom: 10,
    width: 100,
    height: 10,
    x: 0,
    y: 0,
    toJSON: () => ({})
  })
  fireEvent(
    slider,
    new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX,
      clientY: 5
    })
  )
}

function startBlurDrag(): void {
  startSliderDrag(
    screen
      .getByRole('slider', { name: 'Backdrop blur slider' })
      .closest('.MuiSlider-root')!,
    40
  )
}

function endBlurDrag(): void {
  fireEvent(
    document,
    new MouseEvent('pointerup', {
      bubbles: true,
      button: 0,
      clientX: 40,
      clientY: 5
    })
  )
}

const pickerChange = vi.fn()
const colorChange = vi.fn()
const submit = vi.fn()
function View(): ReactElement {
  const { state } = useEditor()
  const { state: commands, add } = useCommand()
  const card = state.steps?.[0]?.children[0]
  const heading = state.steps?.[0]?.children[0]?.children.find(
    (block) => block.__typename === 'TypographyBlock'
  )
  const option = state.steps?.[0]?.children[0]?.children.find(
    (block) => block.__typename === 'RadioQuestionBlock'
  )?.children[0]
  const multiselect = card?.children.find(
    (block) => block.__typename === 'MultiselectBlock'
  )
  const spacer = card?.children.find(
    (block) => block.__typename === 'SpacerBlock'
  )
  return (
    <>
      {spacer?.__typename === 'SpacerBlock' && <Spacer {...spacer} />}
      {card?.__typename === 'CardBlock' && card.coverBlockId != null && (
        <BackgroundMediaImage cardBlock={card} />
      )}
      {multiselect?.__typename === 'MultiselectBlock' && (
        <Multiselect {...multiselect} />
      )}
      <Typography data-testid="selection">{`${state.selectedStep?.id} ${state.selectedBlock?.id} ${state.activeSlide} ${state.activeContent}`}</Typography>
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
      <Button disabled={commands.undo == null}>Undo</Button>
      <TextFieldForm
        id="draft"
        label="Local input"
        initialValue="Saved"
        onSubmit={submit}
      />
      {card?.__typename === 'CardBlock' && card.fullscreen === true && (
        <BackgroundColor />
      )}
      <TitleEdit />
      <DescriptionEdit />
      {card?.__typename === 'CardBlock' && card.backgroundColor != null && (
        <ColorOpacityField
          color={card.backgroundColor}
          onColorChange={colorChange}
        />
      )}
      {card?.__typename === 'CardBlock' && card.backgroundColor != null && (
        <DebouncedHexColorPicker
          color={card.backgroundColor}
          enableAlpha
          onChange={(color) => pickerChange(color)}
          data-testid="card-picker"
        />
      )}
      {heading?.__typename === 'TypographyBlock' &&
        heading.settings?.color != null && (
          <DebouncedHexColorPicker
            color={heading.settings.color}
            onChange={(color) => pickerChange(color)}
            data-testid="typography-picker"
          />
        )}
      {heading?.__typename === 'TypographyBlock' && (
        <InlineEditWrapper block={heading}>
          <Typography>{heading.content}</Typography>
        </InlineEditWrapper>
      )}
      {option?.__typename === 'RadioOptionBlock' && <RadioOption {...option} />}
    </>
  )
}
function Connected({
  journeyId = defaultJourney.id,
  userId = 'alice'
}: {
  journeyId?: string
  userId?: string
}): ReactElement {
  const {
    data,
    appliedUpdate,
    refreshFailed,
    retry,
    accessDenied,
    agentActive
  } = useAdminJourneyQuery(journeyId, userId)
  if (accessDenied) return <Typography>Request access</Typography>
  if (!data?.journey) return <Typography>Loading journey</Typography>
  return (
    <>
      <SnapshotEditor journey={data?.journey} appliedUpdate={appliedUpdate} />
      {agentActive && <Typography role="status">AI agent active</Typography>}
      {refreshFailed && <Button onClick={retry}>Try again</Button>}
    </>
  )
}
const SnapshotEditor = memo(function SnapshotEditor({
  journey,
  appliedUpdate
}: {
  journey?: GetAdminJourney['journey']
  appliedUpdate?: JourneyUpdateNotice
}): ReactElement {
  const steps = useMemo(
    () =>
      transformer(journey?.blocks ?? []) as Array<
        TreeBlock<
          Extract<
            NonNullable<GetAdminJourney['journey']['blocks']>[number],
            { __typename: 'StepBlock' }
          >
        >
      >,
    [journey?.blocks]
  )
  return (
    <JourneyProvider value={{ journey, renderMode: 'admin' }}>
      <EditorProvider
        initialState={{
          steps,
          selectedStep: steps[0],
          selectedBlock:
            steps[0]?.children[0]?.__typename === 'CardBlock' &&
            steps[0].children[0].fullscreen === true
              ? steps[0].children[0]
              : (steps[0]?.children[0]?.children.find(
                  (block) => block.__typename === 'SpacerBlock'
                ) ?? steps[0]?.children[0]?.children[0]),
          activeSlide: ActiveSlide.Content,
          activeContent: ActiveContent.Canvas
        }}
      >
        <JourneyUpdateContext.Provider value={appliedUpdate}>
          <AppliedJourneyUpdate />
          <View />
        </JourneyUpdateContext.Provider>
      </EditorProvider>
    </JourneyProvider>
  )
})
const notice: JourneyUpdateNotice = {
  revision: '2',
  currentRevision: '2',
  focusStepId: 'step-b',
  agentActive: false
}
function revisionMock(value = notice): MockLink.MockedResponse {
  return {
    request: {
      query: ADMIN_JOURNEY_UPDATE,
      variables: { journeyId: defaultJourney.id }
    },
    result: { data: { adminJourneyUpdate: value } },
    maxUsageCount: 20
  }
}
function journeyMock(
  journey = freshJourney,
  delay = 10
): MockLink.MockedResponse {
  return {
    request: { query: GET_ADMIN_JOURNEY, variables: { id: defaultJourney.id } },
    result: { data: { journey } },
    delay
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
    maxUsageCount: 20
  }
}
async function setup(
  mocks: MockLink.MockedResponse[] = [
    revisionMock(),
    journeyMock(),
    positionsMock()
  ],
  seededJourney = initialJourney,
  loadedNotice: JourneyUpdateNotice = {
    ...notice,
    revision: '0',
    currentRevision: '0'
  },
  entryMocks: MockLink.MockedResponse[] = [
    { ...revisionMock(loadedNotice), maxUsageCount: 2, delay: 0 },
    journeyMock(seededJourney, 0),
    positionsMock()
  ]
) {
  const cache = createCache()
  cache.writeQuery({
    query: GET_ADMIN_JOURNEY,
    variables: { id: defaultJourney.id },
    data: { journey: seededJourney }
  })
  const snapshots = new EditorSnapshotLink()
  vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
  let observer: Observer<ApolloLink.Result> | undefined
  const disposed = vi.fn()
  const operations: string[] = []
  const activity = new MutationActivityLink()
  const link = ApolloLink.from([
    activity,
    snapshots,
    new DebounceLink(500),
    editorDispatchLink,
    new ApolloLink((operation, forward) => {
      operations.push(operation.operationName ?? '')
      return forward(operation)
    }),
    ApolloLink.split(
      (operation) => operation.operationType === 'subscription',
      new ApolloLink(
        () =>
          new Observable((sink) => {
            observer = sink
            return disposed
          })
      ),
      new MockLink([...entryMocks, ...mocks])
    )
  ])
  const editor = (journeyId = defaultJourney.id, userId = 'alice') => (
    <MockedProvider cache={cache} link={link}>
      <ThemeProvider>
        <Connected journeyId={journeyId} userId={userId} />
      </ThemeProvider>
    </MockedProvider>
  )
  const view = render(editor())
  await screen.findByTestId('graph')
  const entryOperations = [...operations]
  operations.splice(0, operations.length, 'AdminJourneyUpdateSubscription')
  return {
    cache,
    activity,
    disposed,
    operations,
    entryOperations,
    ...view,
    notifyNow: (value: JourneyUpdateNotice) => {
      expect(observer).toBeDefined()
      act(() => observer?.next({ data: { adminJourneyUpdate: value } }))
    },
    notify: async (value = notice) => {
      await waitFor(() => expect(observer).toBeDefined())
      act(() => observer?.next({ data: { adminJourneyUpdate: value } }))
    },
    disconnect: async () => {
      await waitFor(() => expect(observer).toBeDefined())
      act(() => observer?.error(new Error('offline')))
    },
    rejectNotice: async () => {
      await act(async () => {
        observer?.next({
          errors: [
            new GraphQLError('user is not allowed to view journey', {
              extensions: { code: 'FORBIDDEN' }
            })
          ]
        })
      })
    },
    endSubscription: async (error?: Error) => {
      await act(async () => {
        if (error) observer?.error(error)
        else observer?.complete()
      })
    },
    changeIdentity: (journeyId: string, userId: string) => {
      view.rerender(editor(journeyId, userId))
    }
  }
}

describe('Admin authorization lifetimes', () => {
  function setupAuthorization() {
    let authorized = true
    let readError: Error | undefined
    let holdReads = false
    const pendingReads: Array<() => void> = []
    const subscriptions: Array<{
      observer: Partial<
        Observer<{
          data: { adminJourneyUpdate: JourneyUpdateNotice }
          error?: Error
        }>
      >
      unsubscribe: ReturnType<typeof vi.fn>
    }> = []
    const forbidden = new CombinedGraphQLErrors({
      errors: [
        new GraphQLError('user is not allowed to view journey', {
          extensions: { code: 'FORBIDDEN' }
        })
      ]
    })
    const client = new ApolloClient({
      cache: createCache(),
      link: new ApolloLink(
        (operation) =>
          new Observable((observer) => {
            const respond = () => {
              if (readError) {
                observer.error(readError)
                return
              }
              if (!authorized) {
                observer.error(forbidden)
                return
              }
              if (operation.operationName === 'AdminJourneyUpdate')
                observer.next({ data: { adminJourneyUpdate: notice } })
              else if (operation.operationName === 'GetAdminJourney')
                observer.next({
                  data: {
                    journey: {
                      ...initialJourney,
                      id: operation.variables.id,
                      title: 'Fresh authorized journey'
                    }
                  }
                })
              else observer.next({ data: { blocks: [] } })
              observer.complete()
            }
            if (holdReads) pendingReads.push(respond)
            else respond()
          })
      )
    })
    vi.spyOn(client, 'subscribe').mockImplementation(
      () =>
        ({
          subscribe: (observer: (typeof subscriptions)[number]['observer']) => {
            const subscription = { observer, unsubscribe: vi.fn() }
            subscriptions.push(subscription)
            return subscription
          }
        }) as unknown as ReturnType<typeof client.subscribe>
    )
    vi.mocked(getEditorSnapshotLink).mockReturnValue(undefined)
    const view = renderHook(
      ({ id, userId }) => useAdminJourneyQuery(id, userId),
      {
        initialProps: { id: initialJourney.id, userId: 'alice' },
        wrapper: ({ children }) => (
          <ApolloProvider client={client}>{children}</ApolloProvider>
        )
      }
    )
    return {
      ...view,
      subscriptions,
      forbidden,
      setAuthorized: (value: boolean) => {
        authorized = value
      },
      setReadError: (error: Error) => {
        readError = error
      },
      holdReads: () => {
        holdReads = true
      },
      releaseRead: async () => {
        await act(async () => {
          const respond = pendingReads.shift()
          expect(respond).toBeDefined()
          respond?.()
        })
      },
      releaseReads: async () => {
        holdReads = false
        await act(async () => {
          pendingReads.splice(0).forEach((respond) => respond())
        })
      }
    }
  }

  it.each([
    'success',
    'failure',
    'denial',
    'unmount',
    'navigation',
    'subscription denial'
  ])('closes the mutation read window after %s', async (outcome) => {
    const releases: ReturnType<typeof vi.fn>[] = []
    vi.mocked(beginMutationActivityRead).mockImplementation(() => {
      const release = vi.fn()
      releases.push(release)
      return { release }
    })
    const view = setupAuthorization()
    try {
      await waitFor(() =>
        expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
      )
      expect(releases[0]).toHaveBeenCalled()
      view.holdReads()
      view.rerender({ id: 'journey-b', userId: 'alice' })
      const release = releases[1]
      expect(release).not.toHaveBeenCalled()
      if (outcome === 'unmount') view.unmount()
      else if (outcome === 'navigation')
        view.rerender({ id: 'journey-c', userId: 'alice' })
      else if (outcome === 'subscription denial')
        act(() => view.subscriptions.at(-1)?.observer.error?.(view.forbidden))
      else {
        if (outcome === 'denial') view.setAuthorized(false)
        if (outcome === 'failure') view.setReadError(new Error('offline'))
        await view.releaseReads()
      }
      await waitFor(() => expect(release).toHaveBeenCalled())
    } finally {
      view.unmount()
    }
  })

  it.each([true, false])(
    'rechecks denied A through authorized B and returning A with authorized=%s',
    async (authorized) => {
      const view = setupAuthorization()
      await waitFor(() =>
        expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
      )
      act(() => view.subscriptions[0].observer.error?.(view.forbidden))
      expect(view.result.current.accessDenied).toBe(true)
      expect(view.result.current.data).toBeUndefined()
      view.holdReads()
      view.rerender({ id: 'journey-b', userId: 'alice' })
      expect(view.result.current.data).toBeUndefined()
      expect(view.result.current.accessDenied).toBe(false)
      await view.releaseReads()
      await waitFor(() =>
        expect(view.result.current.data?.journey.id).toBe('journey-b')
      )
      view.holdReads()
      view.setAuthorized(authorized)
      view.rerender({ id: initialJourney.id, userId: 'alice' })
      expect(view.result.current.accessDenied).toBe(false)
      expect(view.result.current.data).toBeUndefined()
      expect(view.result.current.agentActive).toBe(false)
      expect(view.result.current.loading).toBe(true)
      await view.releaseReads()
      if (authorized) {
        await waitFor(() =>
          expect(view.result.current.data?.journey.title).toBe(
            'Fresh authorized journey'
          )
        )
        expect(view.result.current.accessDenied).toBe(false)
      } else {
        await waitFor(() => expect(view.result.current.accessDenied).toBe(true))
        expect(view.result.current.data).toBeUndefined()
        expect(view.result.current.agentActive).toBe(false)
      }
    }
  )

  it.each([true, false])(
    'rechecks access for a changed user on A with authorized=%s',
    async (authorized) => {
      const view = setupAuthorization()
      await waitFor(() =>
        expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
      )
      act(() => view.subscriptions[0].observer.error?.(view.forbidden))
      expect(view.result.current.accessDenied).toBe(true)
      view.setAuthorized(authorized)
      view.holdReads()
      view.rerender({ id: initialJourney.id, userId: 'bob' })
      expect(view.result.current.accessDenied).toBe(false)
      expect(view.result.current.data).toBeUndefined()
      expect(view.result.current.loading).toBe(true)
      if (authorized) {
        await view.releaseRead()
        await view.releaseRead()
        await view.releaseRead()
        expect(view.result.current.data).toBeUndefined()
        expect(view.result.current.loading).toBe(true)
      }
      await view.releaseReads()
      if (authorized) {
        await waitFor(() =>
          expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
        )
        expect(view.result.current.accessDenied).toBe(false)
      } else {
        await waitFor(() => expect(view.result.current.accessDenied).toBe(true))
        expect(view.result.current.data).toBeUndefined()
        expect(view.result.current.agentActive).toBe(false)
        expect(view.subscriptions[1].unsubscribe).toHaveBeenCalledOnce()
      }
    }
  )

  it('ignores late callbacks after changing the Journey and user', async () => {
    const view = setupAuthorization()
    await waitFor(() =>
      expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
    )
    const previous = view.subscriptions[0]
    view.rerender({ id: 'journey-b', userId: 'bob' })
    await waitFor(() =>
      expect(view.result.current.data?.journey.id).toBe('journey-b')
    )
    act(() => {
      view.subscriptions[1].observer.next?.({
        data: { adminJourneyUpdate: { ...notice, agentActive: true } }
      })
      previous.observer.next?.({
        data: { adminJourneyUpdate: { ...notice, agentActive: false } }
      })
      previous.observer.error?.(view.forbidden)
      previous.observer.complete?.()
    })
    expect(previous.unsubscribe).toHaveBeenCalledOnce()
    expect(view.result.current.accessDenied).toBe(false)
    expect(view.result.current.agentActive).toBe(true)
    expect(view.result.current.data?.journey.id).toBe('journey-b')
  })

  it.each(['notice', 'result denial', 'transport denial', 'complete'])(
    'ignores a late %s from a replaced subscription on the same Journey and user',
    async (delivery) => {
      const view = setupAuthorization()
      await waitFor(() =>
        expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
      )
      vi.useFakeTimers()
      try {
        const previous = view.subscriptions[0]
        act(() => previous.observer.error?.(new Error('offline')))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000)
        })
        expect(view.subscriptions).toHaveLength(2)
        act(() =>
          view.subscriptions[1].observer.next?.({
            data: { adminJourneyUpdate: { ...notice, agentActive: true } }
          })
        )
        act(() => {
          if (delivery === 'notice')
            previous.observer.next?.({
              data: { adminJourneyUpdate: { ...notice, agentActive: false } }
            })
          else if (delivery === 'result denial')
            previous.observer.next?.({
              data: { adminJourneyUpdate: notice },
              error: view.forbidden
            })
          else if (delivery === 'transport denial')
            previous.observer.error?.(view.forbidden)
          else previous.observer.complete?.()
        })
        expect(view.result.current.accessDenied).toBe(false)
        expect(view.result.current.agentActive).toBe(true)
        expect(view.result.current.data?.journey.id).toBe(initialJourney.id)
        await act(async () => {
          await vi.advanceTimersByTimeAsync(30_000)
        })
        expect(view.subscriptions).toHaveLength(2)
        expect(view.result.current.agentActive).toBe(true)
      } finally {
        view.unmount()
        vi.useRealTimers()
      }
    }
  )
})

describe('automatic Admin snapshot application', () => {
  it.each(['content', 'read-only Host reference'])(
    'opens and refreshes Journey B while an unrelated write uses its ID as %s',
    async (reference) => {
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      let currentNotice = notice
      let subscriptionObserver: Observer<ApolloLink.Result> | undefined
      let writeObserver: Observer<ApolloLink.Result> | undefined
      const writeDisposed = vi.fn()
      const nextJourney = { ...initialJourney, id: 'journey-b' }
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') {
                  subscriptionObserver = observer
                  return
                }
                if (operation.operationType === 'mutation') {
                  writeObserver = observer
                  return writeDisposed
                }
                if (operation.operationName === 'AdminJourneyUpdate')
                  observer.next({ data: { adminJourneyUpdate: currentNotice } })
                else if (operation.operationName === 'GetAdminJourney')
                  observer.next({ data: { journey: nextJourney } })
                else observer.next({ data: { blocks: [] } })
                observer.complete()
              })
          )
        ])
      })
      const data =
        reference === 'content'
          ? {
              typographyBlockUpdate: {
                id: 'unrelated-heading',
                content: nextJourney.id
              }
            }
          : {
              journeyUpdate: {
                id: 'unrelated-journey',
                host: { id: nextJourney.id }
              }
            }
      const save =
        reference === 'content'
          ? client.mutate({
              mutation: TYPOGRAPHY_BLOCK_UPDATE_CONTENT,
              variables: { id: 'unrelated-heading', content: nextJourney.id }
            })
          : client.mutate({
              mutation: UPDATE_JOURNEY_HOST,
              variables: {
                id: 'unrelated-journey',
                input: { hostId: nextJourney.id }
              }
            })
      const view = renderHook(
        () => useAdminJourneyQuery(nextJourney.id, 'alice'),
        {
          wrapper: ({ children }) => (
            <ApolloProvider client={client}>{children}</ApolloProvider>
          )
        }
      )
      try {
        await waitFor(() =>
          expect(view.result.current.data?.journey.id).toBe(nextJourney.id)
        )
        expect(activity.snapshot(new Set([nextJourney.id])).pending).toBe(0)
        expect(activity.snapshot().pending).toBe(1)
        act(() => {
          currentNotice = { ...notice, revision: '100', currentRevision: '100' }
          subscriptionObserver?.next({
            data: { adminJourneyUpdate: currentNotice }
          })
        })
        await waitFor(() =>
          expect(view.result.current.appliedUpdate).toEqual(currentNotice)
        )
        expect(writeDisposed).not.toHaveBeenCalled()
        writeObserver?.next({ data })
        writeObserver?.complete()
        expect(await save).toMatchObject({ data })
        expect(activity.snapshot().pending).toBe(0)
      } finally {
        view.unmount()
        client.stop()
      }
    }
  )

  it.each(
    [false, true].flatMap((cached) =>
      [
        'before entry',
        'during the entry read',
        'settles during the entry read'
      ].flatMap((timing) =>
        [
          'Share Language refresh of opened Journey',
          'Share Language refresh of unrelated Journey',
          'Share Language refresh undo of opened Journey',
          'Share Language refresh undo of unrelated Journey',
          'Share Language swap undo text restoration of opened Journey',
          'Share Language swap undo text restoration of unrelated Journey',
          'Share Language link of opened Journey',
          'Share Language swap of opened Journey',
          'Share Language link of unrelated Journey',
          'Campaign creation with different Host',
          'Campaign creation with absent Host',
          'Default Journey replacement with different Host',
          'Default Journey replacement with absent Host',
          'Default Journey selection with different Host',
          'Default Journey selection with absent Host',
          'Default Journey selection of opened Journey',
          'QR generation with different Host',
          'QR generation with absent Host',
          'Campaign image URL upload with different Host',
          'Campaign image URL upload with absent Host',
          'Campaign image file allocation with different Host',
          'Campaign image file allocation with absent Host',
          'Team preference',
          'Team invitation with different Host',
          'Team invitation with absent Host',
          'Custom Domain connection with different Host',
          'Custom Domain connection with absent Host',
          'different Host deletion',
          'absent Host deletion',
          'Host creation with different Host',
          'Host creation with absent Host',
          'Journey duplication into the same Team',
          'Journey duplication from the opened Journey',
          'existing Host assignment',
          'Journey creation with different Host',
          'Journey creation with absent Host'
        ].map((write) => ({ cached, timing, write }))
      )
    )
  )(
    'handles $write $timing with cached dependencies=$cached',
    async ({ cached, timing, write }) => {
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      const nextJourney = {
        ...initialJourney,
        id: 'journey-b',
        team: {
          __typename: 'Team' as const,
          id: 'team-a',
          title: 'Shared team',
          publicTitle: 'Shared public team'
        },
        host: write.includes('absent Host')
          ? null
          : {
              __typename: 'Host' as const,
              id: 'host-b',
              teamId: 'team-a',
              title: 'Opened Journey host',
              location: null,
              src1: null,
              src2: null
            }
      }
      const selectsOpenedJourney =
        write === 'Default Journey selection of opened Journey' ||
        (write.startsWith('Share Language') && write.endsWith('opened Journey'))
      let savedJourney = write.startsWith('Share Language')
        ? {
            ...nextJourney,
            title: 'Confirmed Journey title',
            description: 'Confirmed Journey description'
          }
        : nextJourney
      const { mutation, variables, data, operationName } = (() => {
        if (write.startsWith('Share Language')) {
          const linkedId = selectsOpenedJourney
            ? nextJourney.id
            : 'unrelated-journey'
          const row = write.includes('swap') ? eurEnglish : eurFrench
          const refresh = write.includes('refresh') && !write.includes('undo')
          const restore = write.includes('undo')
          const responseField = refresh
            ? 'campaignRegionLanguageSnapshotRefresh'
            : 'campaignRegionLanguageUpdate'
          return {
            mutation: refresh
              ? CAMPAIGN_REGION_LANGUAGE_SNAPSHOT_REFRESH
              : CAMPAIGN_REGION_LANGUAGE_UPDATE,
            variables: refresh
              ? { id: row.id, expectedJourneyId: linkedId }
              : {
                  id: row.id,
                  ...(restore
                    ? { expectedJourneyId: linkedId }
                    : { expectedUrlJourneyId: linkedId }),
                  input: restore
                    ? {
                        title: 'Restored Share Language title',
                        description: 'Restored Share Language description',
                        snapshotEdited: true
                      }
                    : { url: 'https://admin.nextstep.is/journeys/' + linkedId }
                },
            data: {
              [responseField]: {
                ...row,
                journeyId: linkedId,
                journey: {
                  __typename: 'Journey',
                  id: linkedId,
                  slug: 'linked-journey',
                  status: nextJourney.status,
                  title: 'Old Journey title',
                  description: 'Old Journey description'
                }
              }
            },
            operationName: refresh
              ? 'CampaignRegionLanguageSnapshotRefresh'
              : 'CampaignRegionLanguageUpdate'
          }
        }
        if (write.startsWith('Campaign creation'))
          return {
            mutation: CAMPAIGN_CREATE,
            variables: {
              input: {
                teamId: 'team-a',
                title: nextJourney.id,
                defaultLanguageId: '529'
              }
            },
            data: {
              campaignCreate: {
                ...campaign,
                id: 'new-campaign',
                teamId: 'team-a',
                team: { ...campaign.team, id: 'team-a' },
                title: nextJourney.id
              }
            },
            operationName: 'CampaignCreate'
          }
        if (write.startsWith('Default Journey replacement'))
          return {
            mutation: UPDATE_JOURNEY_COLLECTION,
            variables: {
              id: 'existing-collection',
              input: { journeyIds: [nextJourney.id] }
            },
            data: {
              journeyCollectionUpdate: {
                __typename: 'JourneyCollection',
                id: 'existing-collection',
                journeys: [{ __typename: 'Journey', id: nextJourney.id }]
              }
            },
            operationName: 'UpdateJourneyCollection'
          }
        if (write.startsWith('Default Journey selection')) {
          const selectedJourney = {
            __typename: 'Journey',
            id: selectsOpenedJourney ? nextJourney.id : initialJourney.id,
            title: 'Confirmed collection title'
          }
          const collection = {
            __typename: 'JourneyCollection',
            id: 'new-collection',
            journeys: [selectedJourney]
          }
          return {
            mutation: CREATE_JOURNEY_COLLECTION,
            variables: {
              journeyCollectionInput: {
                id: collection.id,
                teamId: 'team-a',
                journeyIds: [selectedJourney.id],
                title: nextJourney.id
              },
              customDomainId: 'existing-domain',
              customDomainUpdateInput: { journeyCollectionId: collection.id }
            },
            data: {
              journeyCollectionCreate: collection,
              customDomainUpdate: {
                __typename: 'CustomDomain',
                id: 'existing-domain',
                journeyCollection: collection
              }
            },
            operationName: 'CreateJourneyCollection'
          }
        }
        if (write.startsWith('QR generation'))
          return {
            mutation: QR_CODE_CREATE,
            variables: {
              input: { teamId: 'team-a', journeyId: initialJourney.id }
            },
            data: {
              qrCodeCreate: {
                __typename: 'QrCode',
                id: 'new-qr-code',
                toJourneyId: initialJourney.id,
                shortLink: {
                  __typename: 'ShortLink',
                  id: 'new-short-link',
                  domain: {
                    __typename: 'ShortLinkDomain',
                    hostname: 'example.com'
                  },
                  pathname: 'new-qr-code',
                  to: 'https://example.com/journey-a'
                }
              }
            },
            operationName: 'QrCodeCreate'
          }
        if (write.startsWith('Campaign image file allocation'))
          return {
            mutation: CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_FILE,
            variables: { teamId: 'team-a' },
            data: {
              createCloudflareUploadByFile: {
                __typename: 'CloudflareImage',
                id: 'new-image',
                uploadUrl: 'https://upload.imagedelivery.net/new-image'
              }
            },
            operationName: 'CreateCloudflareTeamUploadByFile'
          }
        if (write.startsWith('Campaign image URL upload'))
          return {
            mutation: CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_URL,
            variables: {
              teamId: 'team-a',
              url: 'https://example.com/image.jpg'
            },
            data: {
              createCloudflareUploadByUrl: {
                __typename: 'CloudflareImage',
                id: 'new-image',
                url: 'https://imagedelivery.net/new-image'
              }
            },
            operationName: 'CreateCloudflareTeamUploadByUrl'
          }
        if (write.startsWith('Custom Domain connection'))
          return {
            mutation: CREATE_CUSTOM_DOMAIN,
            variables: {
              input: { teamId: 'team-a', name: 'connect.example.com' }
            },
            data: {
              customDomainCreate: {
                __typename: 'CustomDomain',
                id: 'new-domain',
                name: 'connect.example.com',
                apexName: 'example.com',
                journeyCollection: null
              }
            },
            operationName: 'CreateCustomDomain'
          }
        if (write.startsWith('Team invitation'))
          return {
            mutation: USER_TEAM_INVITE_CREATE,
            variables: {
              teamId: 'team-a',
              input: { email: 'invitee@example.com' }
            },
            data: {
              userTeamInviteCreate: {
                __typename: 'UserTeamInvite',
                id: 'new-invite',
                teamId: 'team-a',
                email: 'invitee@example.com'
              }
            },
            operationName: 'UserTeamInviteCreate'
          }
        if (write === 'Team preference')
          return {
            mutation: UPDATE_LAST_ACTIVE_TEAM_ID,
            variables: { input: { lastActiveTeamId: 'team-a' } },
            data: {
              journeyProfileUpdate: {
                __typename: 'JourneyProfile',
                id: 'profile'
              }
            },
            operationName: 'UpdateLastActiveTeamId'
          }
        if (write.startsWith('Host creation'))
          return {
            mutation: CREATE_HOST,
            variables: {
              teamId: 'team-a',
              input: { title: nextJourney.id, location: 'team-a' }
            },
            data: {
              hostCreate: {
                __typename: 'Host',
                id: 'new-host',
                title: nextJourney.id
              }
            },
            operationName: 'CreateHost'
          }
        if (write.startsWith('Journey creation'))
          return {
            mutation: CREATE_JOURNEY,
            variables: {
              journeyId: 'created-journey',
              title: nextJourney.id,
              description: 'Created description',
              stepId: 'created-step',
              cardId: 'created-card',
              imageId: 'created-image',
              alt: 'Created image',
              headlineTypographyContent: 'Created headline',
              bodyTypographyContent: 'Created body',
              captionTypographyContent: 'Created caption',
              teamId: 'team-a'
            },
            data: {
              journeyCreate: {
                ...initialJourney,
                id: 'created-journey',
                title: nextJourney.id
              },
              stepBlockCreate: { __typename: 'StepBlock', id: 'created-step' },
              cardBlockCreate: { __typename: 'CardBlock', id: 'created-card' },
              imageBlockCreate: {
                __typename: 'ImageBlock',
                id: 'created-image'
              },
              headlineTypographyBlockCreate: {
                __typename: 'TypographyBlock',
                id: 'created-headline'
              },
              bodyTypographyBlockCreate: {
                __typename: 'TypographyBlock',
                id: 'created-body'
              },
              captionTypographyBlockCreate: {
                __typename: 'TypographyBlock',
                id: 'created-caption'
              }
            },
            operationName: 'CreateJourney'
          }
        if (write.startsWith('Journey duplication'))
          return {
            mutation: JOURNEY_DUPLICATE,
            variables: {
              id: write.endsWith('opened Journey')
                ? nextJourney.id
                : initialJourney.id,
              teamId: 'team-a'
            },
            data: {
              journeyDuplicate: {
                __typename: 'Journey',
                id: 'new-journey',
                template: false
              }
            },
            operationName: 'JourneyDuplicate'
          }
        if (write === 'existing Host assignment')
          return {
            mutation: UPDATE_JOURNEY_HOST,
            variables: { id: initialJourney.id, input: { hostId: 'host-b' } },
            data: {
              journeyUpdate: {
                __typename: 'Journey',
                id: initialJourney.id,
                host: { __typename: 'Host', id: 'host-b' }
              }
            },
            operationName: 'UpdateJourneyHost'
          }
        return {
          mutation: DELETE_HOST,
          variables: { id: 'host-a', teamId: 'team-a' },
          data: { hostDelete: { __typename: 'Host', id: 'host-a' } },
          operationName: 'DeleteHost'
        }
      })()
      let writeObserver: Observer<ApolloLink.Result> | undefined
      let finishContent: (() => void) | undefined
      const readContent = vi.fn()
      const writeDisposed = vi.fn()
      let holdContent = true
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          new MutationQueueLink(),
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') return
                if (operation.operationType === 'mutation') {
                  expect(operation.operationName).toBe(operationName)
                  expect(operation.variables).toEqual(variables)
                  writeObserver = observer
                  return writeDisposed
                }
                if (operation.operationName === 'GetAdminJourney') {
                  readContent()
                  const journey = savedJourney
                  const finish = () => {
                    observer.next({ data: { journey } })
                    observer.complete()
                  }
                  if (holdContent) {
                    holdContent = false
                    finishContent = finish
                    return
                  }
                  finish()
                  return
                }
                if (operation.operationName === 'AdminJourneyUpdate')
                  observer.next({ data: { adminJourneyUpdate: notice } })
                else observer.next({ data: { blocks: [] } })
                observer.complete()
              })
          )
        ])
      })
      if (cached)
        client.writeQuery({
          query: GET_ADMIN_JOURNEY,
          variables: { id: nextJourney.id },
          data: { journey: nextJourney }
        })
      const wrapper = ({ children }: { children: ReactElement }) => (
        <ApolloProvider client={client}>{children}</ApolloProvider>
      )
      const view = renderHook(({ id }) => useAdminJourneyQuery(id, 'alice'), {
        initialProps: { id: '' },
        wrapper
      })
      const startSave = () =>
        client.mutate({
          mutation,
          variables,
          context: write.startsWith('Share Language')
            ? {
                editorSnapshotWriteIds: [
                  selectsOpenedJourney ? nextJourney.id : 'unrelated-journey'
                ]
              }
            : undefined
        })
      let save: ReturnType<typeof startSave> | undefined
      const settleSave = async () => {
        if (write === 'Default Journey selection of opened Journey')
          savedJourney = { ...nextJourney, title: 'Confirmed collection title' }
        writeObserver?.next({ data })
        writeObserver?.complete()
        expect(await save).toMatchObject({ data })
      }
      try {
        if (timing === 'before entry')
          act(() => {
            save = startSave()
          })
        view.rerender({ id: nextJourney.id })
        if (selectsOpenedJourney && timing === 'before entry') {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300))
          })
          expect(readContent).not.toHaveBeenCalled()
          expect(view.result.current.loading).toBe(true)
          holdContent = false
          await act(settleSave)
        } else {
          await waitFor(() => expect(finishContent).toBeDefined())
          if (timing !== 'before entry')
            act(() => {
              save = startSave()
            })
          if (timing === 'settles during the entry read') await act(settleSave)
          await act(async () => {
            finishContent?.()
          })
          if (
            selectsOpenedJourney &&
            timing !== 'settles during the entry read'
          ) {
            expect(view.result.current.loading).toBe(true)
            expect(writeDisposed).not.toHaveBeenCalled()
            await act(settleSave)
          }
        }
        await waitFor(() => expect(view.result.current.loading).toBe(false))
        expect(view.result.current.data?.journey).toMatchObject(savedJourney)
        if (
          !selectsOpenedJourney &&
          timing !== 'settles during the entry read'
        ) {
          expect(activity.snapshot().pending).toBe(1)
          expect(writeDisposed).not.toHaveBeenCalled()
          await act(settleSave)
        }
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 300))
        })
        expect(readContent).toHaveBeenCalledTimes(
          selectsOpenedJourney && timing !== 'before entry' ? 2 : 1
        )
        expect(view.result.current.data?.journey).toMatchObject(savedJourney)
      } finally {
        if (activity.snapshot().pending) await act(settleSave)
        view.unmount()
        client.stop()
      }
    }
  )

  it.each(
    [false, true].flatMap((cached) =>
      [
        'before entry',
        'during the entry read',
        'settles during the entry read',
        'settled before entry'
      ].flatMap((timing) =>
        ['shared', 'different', 'none'].map((hostRelation) => ({
          cached,
          timing,
          hostRelation
        }))
      )
    )
  )(
    'handles a Host save $timing with $hostRelation Host and cached dependencies=$cached',
    async ({ cached, timing, hostRelation }) => {
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      const host: NonNullable<GetAdminJourney['journey']['host']> = {
        __typename: 'Host',
        id: 'shared-host',
        teamId: 'team-a',
        title: 'Old name',
        location: null,
        src1: null,
        src2: null
      }
      let savedHost = host
      const sharedHost = hostRelation === 'shared'
      const team: NonNullable<GetAdminJourney['journey']['team']> = {
        __typename: 'Team',
        id: host.teamId,
        title: 'Shared team',
        publicTitle: 'Shared public team'
      }
      const nextJourney = {
        ...initialJourney,
        id: 'journey-b',
        team,
        host:
          hostRelation === 'none'
            ? null
            : sharedHost
              ? host
              : { ...host, id: 'different-host', title: 'Other host' }
      }
      let writeObserver: Observer<ApolloLink.Result> | undefined
      let contentRead: (() => void) | undefined
      const readContent = vi.fn()
      const writeDisposed = vi.fn()
      let holdContent = timing !== 'settled before entry'
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          new MutationQueueLink(),
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') return
                if (operation.operationType === 'mutation') {
                  expect(operation.operationName).toBe('UpdateHost')
                  expect(operation.variables).toEqual({
                    id: host.id,
                    teamId: 'team-a',
                    input: { title: 'Confirmed name' }
                  })
                  writeObserver = observer
                  return writeDisposed
                }
                if (operation.operationName === 'GetAdminJourney') {
                  readContent()
                  const journey = {
                    ...nextJourney,
                    host: sharedHost ? savedHost : nextJourney.host
                  }
                  const finish = () => {
                    observer.next({ data: { journey } })
                    observer.complete()
                  }
                  if (holdContent) {
                    holdContent = false
                    contentRead = finish
                    return
                  }
                  finish()
                  return
                }
                if (operation.operationName === 'AdminJourneyUpdate')
                  observer.next({ data: { adminJourneyUpdate: notice } })
                else observer.next({ data: { blocks: [] } })
                observer.complete()
              })
          )
        ])
      })
      client.writeQuery({
        query: GET_ADMIN_JOURNEY,
        variables: { id: initialJourney.id },
        data: { journey: { ...initialJourney, team, host } }
      })
      if (cached)
        client.writeQuery({
          query: GET_ADMIN_JOURNEY,
          variables: { id: nextJourney.id },
          data: { journey: nextJourney }
        })
      const wrapper = ({ children }: { children: ReactElement }) => (
        <ApolloProvider client={client}>{children}</ApolloProvider>
      )
      const view = renderHook(
        ({ id }) => ({
          journey: useAdminJourneyQuery(id, 'alice'),
          host: useHostUpdateMutation()
        }),
        { initialProps: { id: '' }, wrapper }
      )
      const startSave = () =>
        view.result.current.host.updateHost({
          id: host.id,
          teamId: 'team-a',
          input: { title: 'Confirmed name' }
        })
      let save: ReturnType<typeof startSave> | undefined
      const settleSave = async () => {
        savedHost = { ...host, title: 'Confirmed name' }
        writeObserver?.next({ data: { hostUpdate: savedHost } })
        writeObserver?.complete()
        expect(await save).toMatchObject({
          id: host.id,
          title: 'Confirmed name'
        })
      }
      const finishContentRead = async () => {
        const finish = contentRead
        contentRead = undefined
        finish?.()
      }
      try {
        const startsBeforeEntry =
          timing === 'before entry' ||
          timing === 'settled before entry' ||
          (!cached && timing === 'settles during the entry read')
        if (startsBeforeEntry)
          act(() => {
            save = startSave()
          })
        if (timing === 'settled before entry') await act(settleSave)
        view.rerender({ id: nextJourney.id })
        if (sharedHost && cached && timing === 'before entry') {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300))
          })
          expect(readContent).not.toHaveBeenCalled()
          expect(view.result.current.journey.loading).toBe(true)
          holdContent = false
          await act(settleSave)
        } else if (timing !== 'settled before entry') {
          await waitFor(() => expect(contentRead).toBeDefined())
          if (!startsBeforeEntry)
            act(() => {
              save = startSave()
            })
          if (timing === 'settles during the entry read') {
            await act(settleSave)
            expect(
              client.readQuery<GetAdminJourney>({
                query: GET_ADMIN_JOURNEY,
                variables: { id: initialJourney.id }
              })?.journey.host?.title
            ).toBe('Confirmed name')
          }
          await act(finishContentRead)
          if (timing !== 'settles during the entry read') {
            expect(activity.snapshot().pending).toBe(1)
            expect(writeDisposed).not.toHaveBeenCalled()
            if (sharedHost) {
              expect(view.result.current.journey.loading).toBe(true)
              await act(settleSave)
            }
          }
        }
        await waitFor(() =>
          expect(view.result.current.journey.loading).toBe(false)
        )
        expect(view.result.current.journey.data?.journey.host).toEqual(
          sharedHost ? { ...host, title: 'Confirmed name' } : nextJourney.host
        )
        if (!sharedHost && timing !== 'settles during the entry read') {
          expect(activity.snapshot().pending).toBe(
            Number(timing !== 'settled before entry')
          )
          if (timing !== 'settled before entry') {
            expect(writeDisposed).not.toHaveBeenCalled()
            await act(settleSave)
          }
          expect(view.result.current.journey.data?.journey.host).toEqual(
            nextJourney.host
          )
        }
        expect(
          client.readQuery<GetAdminJourney>({
            query: GET_ADMIN_JOURNEY,
            variables: { id: initialJourney.id }
          })?.journey.host?.title
        ).toBe('Confirmed name')
        expect(readContent).toHaveBeenCalledTimes(
          !sharedHost ||
            timing === 'settled before entry' ||
            (cached && timing === 'before entry')
            ? 1
            : 2
        )
      } finally {
        if (activity.snapshot().pending) await act(settleSave)
        view.unmount()
        client.stop()
      }
    }
  )

  it.each(
    [false, true].flatMap((cached) =>
      [
        'before entry',
        'during the entry read',
        'settles during the entry read',
        'settled before entry'
      ].map((timing) => ({ cached, timing }))
    )
  )(
    'preserves a shared Team save $timing with cached dependencies=$cached',
    async ({ cached, timing }) => {
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      const team: NonNullable<GetAdminJourney['journey']['team']> = {
        __typename: 'Team',
        id: 'shared-team',
        title: 'Old name',
        publicTitle: 'Old public name'
      }
      let savedTeam = team
      const nextJourney = { ...initialJourney, id: 'journey-b', team }
      let writeObserver: Observer<ApolloLink.Result> | undefined
      let contentRead: (() => void) | undefined
      const readContent = vi.fn()
      const writeDisposed = vi.fn()
      let holdContent = timing !== 'settled before entry'
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          new MutationQueueLink(),
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') return
                if (operation.operationType === 'mutation') {
                  expect(operation.operationName).toBe('TeamUpdate')
                  expect(operation.variables).toEqual({
                    id: team.id,
                    input: {
                      title: 'Confirmed name',
                      publicTitle: 'Confirmed public name'
                    }
                  })
                  writeObserver = observer
                  return writeDisposed
                }
                if (operation.operationName === 'GetAdminJourney') {
                  readContent()
                  const journey = { ...nextJourney, team: savedTeam }
                  const finish = () => {
                    observer.next({ data: { journey } })
                    observer.complete()
                  }
                  if (holdContent) {
                    holdContent = false
                    contentRead = finish
                    return
                  }
                  finish()
                  return
                }
                if (operation.operationName === 'AdminJourneyUpdate')
                  observer.next({ data: { adminJourneyUpdate: notice } })
                else observer.next({ data: { blocks: [] } })
                observer.complete()
              })
          )
        ])
      })
      client.writeQuery({
        query: GET_ADMIN_JOURNEY,
        variables: { id: initialJourney.id },
        data: { journey: { ...initialJourney, team } }
      })
      if (cached)
        client.writeQuery({
          query: GET_ADMIN_JOURNEY,
          variables: { id: nextJourney.id },
          data: { journey: nextJourney }
        })
      const wrapper = ({ children }: { children: ReactElement }) => (
        <ApolloProvider client={client}>{children}</ApolloProvider>
      )
      const view = renderHook(({ id }) => useAdminJourneyQuery(id, 'alice'), {
        initialProps: { id: '' },
        wrapper
      })
      const startSave = () =>
        client.mutate<TeamUpdate, TeamUpdateVariables>({
          mutation: TEAM_UPDATE,
          variables: {
            id: team.id,
            input: {
              title: 'Confirmed name',
              publicTitle: 'Confirmed public name'
            }
          }
        })
      let save: ReturnType<typeof startSave> | undefined
      const settleSave = async () => {
        savedTeam = {
          ...team,
          title: 'Confirmed name',
          publicTitle: 'Confirmed public name'
        }
        writeObserver?.next({ data: { teamUpdate: savedTeam } })
        writeObserver?.complete()
        expect(await save).toMatchObject({
          data: { teamUpdate: savedTeam }
        })
      }
      const finishContentRead = async () => {
        const finish = contentRead
        contentRead = undefined
        finish?.()
      }
      try {
        const startsBeforeEntry =
          timing === 'before entry' ||
          timing === 'settled before entry' ||
          (!cached && timing === 'settles during the entry read')
        if (startsBeforeEntry)
          act(() => {
            save = startSave()
          })
        if (timing === 'settled before entry') await act(settleSave)
        view.rerender({ id: nextJourney.id })
        if (cached && timing === 'before entry') {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300))
          })
          expect(readContent).not.toHaveBeenCalled()
          expect(view.result.current.loading).toBe(true)
          holdContent = false
          await act(settleSave)
        } else if (timing !== 'settled before entry') {
          await waitFor(() => expect(contentRead).toBeDefined())
          if (!startsBeforeEntry)
            act(() => {
              save = startSave()
            })
          if (timing === 'settles during the entry read') {
            await act(settleSave)
            expect(
              client.readQuery<GetAdminJourney>({
                query: GET_ADMIN_JOURNEY,
                variables: { id: initialJourney.id }
              })?.journey.team?.title
            ).toBe('Confirmed name')
          }
          await act(finishContentRead)
          if (timing !== 'settles during the entry read') {
            expect(activity.snapshot().pending).toBe(1)
            expect(writeDisposed).not.toHaveBeenCalled()
            expect(view.result.current.loading).toBe(true)
            await act(settleSave)
          }
        }
        await waitFor(() => expect(view.result.current.loading).toBe(false))
        expect(view.result.current.data?.journey.team).toEqual(savedTeam)
        expect(
          client.readQuery<GetAdminJourney>({
            query: GET_ADMIN_JOURNEY,
            variables: { id: initialJourney.id }
          })?.journey.team
        ).toEqual(savedTeam)
        expect(readContent).toHaveBeenCalledTimes(
          timing === 'settled before entry' ||
            (cached && timing === 'before entry')
            ? 1
            : 2
        )
      } finally {
        if (activity.snapshot().pending) await act(settleSave)
        view.unmount()
        client.stop()
      }
    }
  )

  it.each([
    ['before entry', false, 'Publish'],
    ['during the entry read', false, 'Publish'],
    ['settles during the entry read', false, 'Publish'],
    ['before entry', true, 'Publish'],
    ['during the entry read', true, 'Publish'],
    ['before entry', false, 'Host assignment'],
    ['during the entry read', false, 'Host assignment'],
    ['settles during the entry read', false, 'Host assignment'],
    ['before entry', true, 'Host assignment'],
    ['during the entry read', true, 'Host assignment'],
    ['before entry', true, 'theme save'],
    ['during the entry read', true, 'theme save'],
    ['before entry', true, 'chat removal'],
    ['during the entry read', true, 'chat removal']
  ] as const)(
    'guards entry %s only on the journey being opened, sameJourney=%s, write=%s',
    async (timing, sameJourney, write) => {
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      const nextJourney: GetAdminJourney['journey'] = {
        ...initialJourney,
        id: 'journey-b',
        blocks: [],
        journeyTheme: {
          __typename: 'JourneyTheme',
          id: 'theme-b',
          headerFont: 'Arial',
          bodyFont: 'Arial',
          labelFont: 'Arial'
        },
        chatButtons: [
          {
            __typename: 'ChatButton',
            id: 'chat-b',
            link: null,
            platform: null,
            customizable: null
          }
        ]
      }
      const publishedJourney = sameJourney ? nextJourney : initialJourney
      const remainsPending = timing !== 'settles during the entry read'
      let writeObserver: Observer<ApolloLink.Result> | undefined
      let contentObserver: Observer<ApolloLink.Result> | undefined
      const writeDisposed = vi.fn()
      const reads: string[] = []
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          new MutationQueueLink(),
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') return
                if (operation.operationType === 'mutation') {
                  writeObserver = observer
                  return writeDisposed
                }
                const journeyId =
                  operation.variables.id ??
                  operation.variables.journeyId ??
                  operation.variables.journeyIds[0]
                reads.push(`${journeyId}:${operation.operationName}`)
                if (operation.operationName === 'GetAdminJourney') {
                  if (journeyId === nextJourney.id) {
                    contentObserver = observer
                    return
                  }
                  observer.next({ data: { journey: initialJourney } })
                } else if (operation.operationName === 'AdminJourneyUpdate') {
                  observer.next({ data: { adminJourneyUpdate: notice } })
                } else {
                  observer.next({ data: { blocks: [] } })
                }
                observer.complete()
              })
          )
        ])
      })
      if (write !== 'Publish')
        client.writeQuery({
          query: GET_ADMIN_JOURNEY,
          variables: { id: nextJourney.id },
          data: { journey: nextJourney }
        })
      const wrapper = ({ children }: { children: ReactElement }) => (
        <ApolloProvider client={client}>{children}</ApolloProvider>
      )
      const view = renderHook(({ id }) => useAdminJourneyQuery(id, 'alice'), {
        initialProps: { id: initialJourney.id },
        wrapper
      })
      await waitFor(() => expect(view.result.current.loading).toBe(false))
      const { result: mutationResult, ...mutationOptions } =
        write === 'Host assignment'
          ? {
              mutation: UPDATE_JOURNEY_HOST,
              variables: {
                id: publishedJourney.id,
                input: { hostId: 'new-host' }
              },
              result: {
                journeyUpdate: {
                  __typename: 'Journey',
                  id: publishedJourney.id,
                  host: { __typename: 'Host', id: 'new-host' }
                }
              }
            }
          : write === 'theme save'
            ? {
                mutation: JOURNEY_FONTS_UPDATE,
                variables: { id: 'theme-b', input: { headerFont: 'Arial' } },
                result: {
                  journeyThemeUpdate: {
                    ...nextJourney.journeyTheme,
                    journeyId: nextJourney.id
                  }
                }
              }
            : write === 'chat removal'
              ? {
                  mutation: JOURNEY_CHAT_BUTTON_REMOVE,
                  variables: { chatButtonRemoveId: 'chat-b' },
                  result: {
                    chatButtonRemove: { __typename: 'ChatButton', id: 'chat-b' }
                  }
                }
              : {
                  mutation: PUBLISH_DRAFT_JOURNEY,
                  variables: { id: publishedJourney.id },
                  context: { editorSnapshotJourneyId: publishedJourney.id },
                  result: { journeyPublish: publishedJourney }
                }
      const startWrite = () =>
        client.mutate({ ...mutationOptions, fetchPolicy: 'no-cache' })
      let pendingWrite: ReturnType<typeof startWrite> | undefined
      const settleWrite = async () => {
        writeObserver?.next({ data: mutationResult })
        writeObserver?.complete()
        expect(await pendingWrite).toMatchObject({ data: mutationResult })
      }
      if (timing === 'before entry') pendingWrite = startWrite()
      view.rerender({ id: nextJourney.id })
      try {
        const finishContentRead = async () => {
          await waitFor(() => expect(contentObserver).toBeDefined())
          const observer = contentObserver
          contentObserver = undefined
          observer?.next({ data: { journey: nextJourney } })
          observer?.complete()
        }
        if (timing !== 'before entry') {
          await waitFor(() => expect(contentObserver).toBeDefined())
          pendingWrite = startWrite()
        }
        if (!remainsPending) await act(settleWrite)
        if (timing !== 'before entry' || !sameJourney)
          await act(finishContentRead)
        expect(activity.snapshot().pending).toBe(Number(remainsPending))
        if (remainsPending) expect(writeDisposed).not.toHaveBeenCalled()
        if (sameJourney) {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300))
          })
          expect(view.result.current.loading).toBe(true)
          expect(view.result.current.data).toBeUndefined()
          if (timing === 'before entry')
            expect(
              reads.filter((read) => read.startsWith(nextJourney.id))
            ).toEqual([])
          await act(settleWrite)
          await act(finishContentRead)
        }
        await waitFor(() => expect(view.result.current.loading).toBe(false))
        expect(view.result.current.data?.journey.id).toBe(nextJourney.id)
        if (!sameJourney) {
          expect(activity.snapshot().pending).toBe(Number(remainsPending))
          if (remainsPending) expect(writeDisposed).not.toHaveBeenCalled()
          expect(
            reads.filter((read) => read.startsWith(nextJourney.id))
          ).toEqual([
            'journey-b:AdminJourneyUpdate',
            'journey-b:GetAdminJourney',
            'journey-b:GetStepBlocksWithPosition',
            'journey-b:AdminJourneyUpdate'
          ])
        }
      } finally {
        if (activity.snapshot().pending) await act(settleWrite)
        view.unmount()
        client.stop()
      }
    }
  )

  it.each(['before entry', 'during the entry read'] as const)(
    'preserves a queued Typography save started %s across reopening the editor',
    async (timing) => {
      const activity = new MutationActivityLink()
      const snapshots = new EditorSnapshotLink()
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        activity.beginRead()
      )
      vi.mocked(getEditorSnapshotLink).mockReturnValue(snapshots)
      let savedJourney = initialJourney
      let savedRevision = '10'
      let holdContent = false
      let contentRead: Observer<ApolloLink.Result> | undefined
      const writes: Array<{
        content: string
        observer: Observer<ApolloLink.Result>
      }> = []
      const readContent = vi.fn()
      const client = new ApolloClient({
        cache: createCache(),
        link: ApolloLink.from([
          snapshots,
          activity,
          new DebounceLink(500),
          new MutationQueueLink(),
          editorDispatchLink,
          new ApolloLink(
            (operation) =>
              new Observable((observer) => {
                if (operation.operationType === 'subscription') return
                if (operation.operationType === 'mutation') {
                  writes.push({
                    content: operation.variables.content,
                    observer
                  })
                  return
                }
                if (operation.operationName === 'GetAdminJourney') {
                  readContent()
                  if (holdContent) {
                    contentRead = observer
                    return
                  }
                  observer.next({ data: { journey: savedJourney } })
                } else if (operation.operationName === 'AdminJourneyUpdate') {
                  observer.next({
                    data: {
                      adminJourneyUpdate: {
                        ...notice,
                        revision: '7',
                        currentRevision: savedRevision
                      }
                    }
                  })
                } else {
                  observer.next({ data: { blocks: [] } })
                }
                observer.complete()
              })
          )
        ])
      })
      const page = (open: boolean) => (
        <ApolloProvider client={client}>
          <ThemeProvider>
            {open ? <Connected /> : <Typography>Home</Typography>}
          </ThemeProvider>
        </ApolloProvider>
      )
      const view = render(page(true))
      await screen.findByTestId('graph')
      const startSave = () =>
        client.mutate({
          mutation: TYPOGRAPHY_BLOCK_UPDATE_CONTENT,
          variables: { id: 'heading-a', content: 'Earlier heading' }
        })
      let firstSave: ReturnType<typeof startSave>
      if (timing === 'before entry') {
        firstSave = startSave()
        expect(writes).toHaveLength(1)
        fireEvent.change(screen.getByRole('textbox', { name: '' }), {
          target: { value: 'Queued heading' }
        })
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 550))
        })
        view.rerender(page(false))
        readContent.mockClear()
        view.rerender(page(true))
      } else {
        view.rerender(page(false))
        holdContent = true
        view.rerender(page(true))
        await waitFor(() => expect(contentRead).toBeDefined())
        firstSave = startSave()
        expect(writes).toHaveLength(1)
        void client.mutate({
          mutation: TYPOGRAPHY_BLOCK_UPDATE_CONTENT,
          variables: { id: 'heading-a', content: 'Queued heading' },
          optimisticResponse: {
            typographyBlockUpdate: {
              __typename: 'TypographyBlock',
              id: 'heading-a',
              content: 'Queued heading'
            }
          }
        })
        await act(async () => {
          contentRead?.next({ data: { journey: initialJourney } })
          contentRead?.complete()
        })
        holdContent = false
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300))
      })
      expect(activity.snapshot().pending).toBe(2)
      expect(writes).toHaveLength(1)
      expect(screen.getByText('Loading journey')).toBeInTheDocument()
      expect(screen.queryByTestId('graph')).not.toBeInTheDocument()
      if (timing === 'before entry') expect(readContent).not.toHaveBeenCalled()
      const settleWrite = (index: number, revision: string) => {
        const { content, observer } = writes[index]
        savedRevision = revision
        savedJourney = {
          ...initialJourney,
          blocks: initialJourney.blocks!.map((block) =>
            block.__typename === 'TypographyBlock'
              ? { ...block, content }
              : block
          )
        }
        observer.next({
          data: {
            typographyBlockUpdate: {
              __typename: 'TypographyBlock',
              id: 'heading-a',
              content
            }
          }
        })
        observer.complete()
      }
      await act(async () => {
        settleWrite(0, '11')
        await firstSave
      })
      expect(writes.map(({ content }) => content)).toEqual([
        'Earlier heading',
        'Queued heading'
      ])
      expect(screen.getByText('Loading journey')).toBeInTheDocument()
      await act(async () => settleWrite(1, '12'))
      await waitFor(() =>
        expect(screen.getByTestId('graph')).toHaveTextContent('Queued heading')
      )
      expect(activity.snapshot().pending).toBe(0)
      expect(screen.getByRole('textbox', { name: '' })).toHaveValue(
        'Queued heading'
      )
      view.unmount()
      client.stop()
    }
  )

  it('withholds cached entry content until both payloads have a stable paired revision', async () => {
    const loaded = { ...notice, revision: '7', currentRevision: '10' }
    const missed = { ...notice, revision: '11', currentRevision: '11' }
    const entry = setup([], initialJourney, loaded, [
      { ...revisionMock(loaded), maxUsageCount: 1, delay: 0 },
      journeyMock(initialJourney, 50),
      positionsMock(),
      { ...revisionMock(missed), delay: 0 },
      journeyMock(freshJourney, 0)
    ])
    expect(screen.getByText('Loading journey')).toBeInTheDocument()
    expect(screen.queryByTestId('graph')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    const view = await entry
    expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    expect(screen.getByTestId('graph')).not.toHaveTextContent(
      'Original heading'
    )
    expect(view.entryOperations).toEqual([
      'AdminJourneyUpdateSubscription',
      'AdminJourneyUpdate',
      'GetAdminJourney',
      'GetStepBlocksWithPosition',
      'AdminJourneyUpdate',
      'AdminJourneyUpdate',
      'GetAdminJourney',
      'GetStepBlocksWithPosition',
      'AdminJourneyUpdate'
    ])
    const input = screen.getByRole('textbox', { name: 'Local input' })
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'Draft after stable entry' } })
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    act(() => input.focus())
    await view.notify(missed)
    expect(input).toHaveFocus()
    expect(input).toHaveValue('Draft after stable entry')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    expect(view.operations).not.toContain('GetAdminJourney')
  })

  it.each([
    ['unchanged', false],
    ['Admin-only save', false],
    ['unchanged', true],
    ['Admin-only save', true]
  ] as const)(
    'preserves a new draft after the delayed first %s notice, reconnect=%s',
    async (change, reconnect) => {
      const loaded = { ...notice, revision: '7', currentRevision: '10' }
      const delivered = {
        ...loaded,
        currentRevision: change === 'unchanged' ? '10' : '11'
      }
      const view = await setup([], initialJourney, loaded)
      fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
      const input = screen.getByRole('textbox', { name: 'Local input' })
      act(() => input.focus())
      fireEvent.change(input, { target: { value: 'Keep the entry draft' } })
      vi.useFakeTimers()
      try {
        if (reconnect) {
          await view.endSubscription(new Error('offline'))
          await act(async () => vi.advanceTimersByTimeAsync(2000))
        }
        view.notifyNow(delivered)
        await act(async () => vi.advanceTimersByTimeAsync(1000))

        expect(input).toHaveValue('Keep the entry draft')
        expect(input).toHaveFocus()
        expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
        expect(submit).not.toHaveBeenCalled()
        expect(view.operations).not.toContain('GetAdminJourney')
        expect(view.operations).not.toContain('AdminJourneyUpdate')
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each([false, true])(
    'applies an agent save missed after entry once, reconnect=%s',
    async (reconnect) => {
      const loaded = { ...notice, revision: '7', currentRevision: '10' }
      const missed = { ...notice, revision: '11', currentRevision: '11' }
      const view = await setup(
        [revisionMock(missed), journeyMock(), positionsMock()],
        initialJourney,
        loaded
      )
      fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
      const input = screen.getByRole('textbox', { name: 'Local input' })
      act(() => input.focus())
      fireEvent.change(input, {
        target: { value: 'Draft before the missed save' }
      })
      if (reconnect) {
        vi.useFakeTimers()
        await view.endSubscription(new Error('offline'))
        await act(async () => vi.advanceTimersByTimeAsync(2000))
        vi.useRealTimers()
      }
      await view.notify(missed)
      await waitFor(() =>
        expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
      )
      expect(screen.getByRole('textbox', { name: 'Local input' })).toHaveValue(
        'Saved'
      )
      expect(input).not.toHaveFocus()
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
      expect(submit).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
      const nextInput = screen.getByRole('textbox', { name: 'Local input' })
      act(() => nextInput.focus())
      fireEvent.change(nextInput, {
        target: { value: 'Draft after the missed save' }
      })
      vi.useFakeTimers()
      try {
        await view.endSubscription(new Error('offline'))
        await act(async () => vi.advanceTimersByTimeAsync(2000))
        view.notifyNow(missed)
        await act(async () => vi.advanceTimersByTimeAsync(1000))
        expect(nextInput).toHaveValue('Draft after the missed save')
        expect(nextInput).toHaveFocus()
        expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
        expect(
          view.operations.filter((name) => name === 'GetAdminJourney')
        ).toHaveLength(1)
      } finally {
        vi.useRealTimers()
      }
    }
  )

  describe.each([
    {
      control: 'Spacer Height',
      dragX: 47,
      savedValue: '100',
      heldValue: '200',
      blur: 20
    },
    {
      control: 'Image Zoom',
      dragX: 40,
      savedValue: '1',
      heldValue: '1.4',
      blur: 20
    },
    {
      control: 'Backdrop blur',
      dragX: 40,
      savedValue: '80',
      heldValue: '40',
      blur: 20
    },
    {
      control: 'Backdrop blur',
      dragX: 40,
      savedValue: '80',
      heldValue: '40',
      blur: null
    },
    {
      control: 'Multiselect',
      dragX: 0,
      savedValue: '1',
      heldValue: '0',
      blur: 20
    }
  ] as const)(
    '$control canceled gesture with saved blur $blur',
    ({ control, dragX, savedValue, heldValue, blur }) => {
      it.each(['touchcancel', 'pointercancel'] as const)(
        'restores saved values after %s and permits a later Admin refresh without saving',
        async (cancelEvent) => {
          const seed = (journey: GetAdminJourney['journey']) => {
            if (control === 'Backdrop blur') return withCardBlur(journey, blur)
            if (control === 'Multiselect')
              return multiselectJourney(journey, 1, 3)
            return withSliderBlock(journey, control)
          }
          const adminSave = {
            revision: '0',
            currentRevision: '1',
            focusStepId: null,
            agentActive: false
          }
          const view = await setup(
            [
              revisionMock(adminSave),
              journeyMock(seed(pollJourney('Admin label'))),
              positionsMock()
            ],
            seed(initialJourney)
          )
          if (control === 'Spacer Height') {
            fireEvent.click(
              screen.getByRole('button', { name: /Spacer Height/ })
            )
          }
          const getSlider = () =>
            control === 'Multiselect'
              ? screen.getByRole('slider', { name: 'Min selections' })
              : screen.getByRole('slider')
          const slider = getSlider().closest('.MuiSlider-root')!
          if (cancelEvent === 'pointercancel') {
            startSliderDrag(slider, dragX)
          } else {
            vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
              left: 0,
              right: 100,
              top: 0,
              bottom: 10,
              width: 100,
              height: 10,
              x: 0,
              y: 0,
              toJSON: () => ({})
            })
            fireEvent.touchStart(slider, {
              changedTouches: [{ identifier: 1, clientX: dragX, clientY: 5 }]
            })
          }
          expect(getSlider()).toHaveValue(heldValue)
          expect(hasUnsavedEditorDraft()).toBe(true)
          if (cancelEvent === 'touchcancel') {
            fireEvent.touchCancel(slider, {
              changedTouches: [{ identifier: 1, clientX: dragX, clientY: 5 }]
            })
          } else {
            fireEvent(
              slider,
              new MouseEvent('pointercancel', { bubbles: true })
            )
          }
          expect(getSlider()).toHaveValue(savedValue)
          expect(hasUnsavedEditorDraft()).toBe(false)
          fireEvent.touchMove(document, {
            changedTouches: [{ identifier: 1, clientX: 70, clientY: 5 }]
          })
          fireEvent.touchEnd(document, {
            changedTouches: [{ identifier: 1, clientX: 70, clientY: 5 }]
          })
          fireEvent(
            document,
            new MouseEvent('pointermove', {
              bubbles: true,
              buttons: 1,
              clientX: 70,
              clientY: 5
            })
          )
          fireEvent(
            document,
            new MouseEvent('pointerup', {
              bubbles: true,
              button: 0,
              clientX: 70,
              clientY: 5
            })
          )
          expect(getSlider()).toHaveValue(savedValue)
          expect(hasUnsavedEditorDraft()).toBe(false)
          if (control === 'Backdrop blur') {
            expect(
              view.cache
                .readQuery<GetAdminJourney>({
                  query: GET_ADMIN_JOURNEY,
                  variables: { id: defaultJourney.id }
                })
                ?.journey.blocks?.find(
                  (block) => block.__typename === 'CardBlock'
                )
            ).toMatchObject({
              backdropBlur: blur
            })
          }
          expect(view.activity.snapshot().pending).toBe(0)
          expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
          await view.notify(adminSave)
          expect(
            await screen.findByText('Admin label', { exact: true })
          ).toBeInTheDocument()
          expect(
            view.operations.filter((name) =>
              [
                'SpacerSpacingUpdate',
                'CoverImageBlockUpdate',
                'CardBlockBackdropBlurUpdate',
                'MultiselectBlockUpdate_SettingsPanel'
              ].includes(name)
            )
          ).toEqual([])
          expect(hasUnsavedEditorDraft()).toBe(false)
        }
      )
    }
  )

  describe('Adjust View gesture', () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const getPoint = () => screen.getByTestId('focal-point-dot')
    const getImage = () => getPoint().parentElement!
    const cachedPoint = (
      view: Awaited<ReturnType<typeof setup>>,
      optimistic = true
    ) => {
      const image = view.cache.extract(optimistic)['ImageBlock:image']
      return { focalLeft: image?.focalLeft, focalTop: image?.focalTop }
    }
    const startDrag = () => {
      const image = getImage()
      image.setPointerCapture = vi.fn()
      vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        right: 100,
        top: 0,
        bottom: 100,
        width: 100,
        height: 100,
        x: 0,
        y: 0,
        toJSON: () => ({})
      })
      fireEvent(
        image,
        new MouseEvent('pointerdown', {
          bubbles: true,
          button: 0,
          clientX: 80,
          clientY: 20
        })
      )
      return image
    }
    const endDrag = (image: Element) =>
      fireEvent(
        image,
        new MouseEvent('pointerup', { bubbles: true, button: 0 })
      )

    it('preserves a held preview through cover removal until local save settlement', async () => {
      const saved = vi.fn(() => ({
        data: {
          imageBlockUpdate: {
            ...withSliderBlock(initialJourney, 'Image Zoom').blocks!.at(-1),
            focalLeft: 80,
            focalTop: 20
          }
        }
      }))
      const view = await setup(
        [
          revisionMock(adminSave),
          journeyMock(pollJourney('Admin label')),
          positionsMock(),
          {
            request: {
              query: COVER_IMAGE_BLOCK_UPDATE,
              variables: {
                id: 'image',
                input: {
                  src: 'https://example.com/image.jpg',
                  alt: 'Background',
                  blurhash: '',
                  width: 1920,
                  height: 1080,
                  focalLeft: 80,
                  focalTop: 20
                }
              }
            },
            result: saved,
            delay: 400
          }
        ],
        withSliderBlock(initialJourney, 'Image Zoom')
      )
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        view.activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        view.activity.beginRead()
      )
      try {
        const image = startDrag()
        await waitFor(() =>
          expect(cachedPoint(view)).toEqual({ focalLeft: 80, focalTop: 20 })
        )
        expect(cachedPoint(view, false)).toEqual({
          focalLeft: 50,
          focalTop: 50
        })
        await view.notify(adminSave)
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100))
        })
        expect(getPoint()).toHaveStyle({ left: '80%', top: '20%' })
        expect(view.operations).not.toContain('GetAdminJourney')
        expect(hasUnsavedEditorDraft()).toBe(true)
        expect(view.operations).not.toContain('CoverImageBlockUpdate')
        endDrag(image)
        expect(view.activity.snapshot().pending).toBe(1)
        expect(hasUnsavedEditorDraft()).toBe(false)
        await view.notify(adminSave)
        expect(view.operations).not.toContain('GetAdminJourney')
        await waitFor(() => expect(saved).toHaveBeenCalledOnce())
        expect(
          await screen.findByText('Admin label', { exact: true })
        ).toBeInTheDocument()
        expect(screen.queryByTestId('focal-point-dot')).not.toBeInTheDocument()
      } finally {
        view.unmount()
        vi.mocked(getMutationActivity).mockReturnValue({
          pending: 0,
          revision: 0,
          settled: 0
        })
      }
    })

    it('defers cover removal when a drag starts during the snapshot read', async () => {
      const read = vi.fn(() => ({ data: { journey: freshJourney } }))
      const view = await setup(
        [
          revisionMock(adminSave),
          { ...journeyMock(freshJourney, 200), result: read },
          positionsMock()
        ],
        withSliderBlock(initialJourney, 'Image Zoom')
      )
      await view.notify(adminSave)
      await waitFor(() => expect(view.operations).toContain('GetAdminJourney'))
      startDrag()
      await waitFor(() => expect(read).toHaveBeenCalledOnce())
      await waitFor(() =>
        expect(
          view.operations.filter((name) => name === 'AdminJourneyUpdate')
        ).toHaveLength(2)
      )
      expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
      expect(getPoint()).toHaveStyle({ left: '80%', top: '20%' })
      expect(hasUnsavedEditorDraft()).toBe(true)
      expect(view.operations).not.toContain('CoverImageBlockUpdate')
    })

    it.each([
      { focalLeft: 50, focalTop: 50 },
      { focalLeft: 80, focalTop: 20 },
      { focalLeft: 30, focalTop: 70 },
      { focalLeft: null, focalTop: null }
    ])(
      'cancels the held preview and shows the committed MCP point $focalLeft, $focalTop without saving',
      async (committedPoint) => {
        const laterAdminSave = { ...notice, currentRevision: '3' }
        const committedJourney = withSliderBlock(freshJourney, 'Image Zoom')
        const view = await setup(
          [
            { ...revisionMock(), maxUsageCount: 2 },
            journeyMock({
              ...committedJourney,
              blocks: committedJourney.blocks!.map((block) =>
                block.__typename === 'ImageBlock'
                  ? { ...block, ...committedPoint }
                  : block
              )
            }),
            positionsMock(),
            revisionMock(laterAdminSave),
            journeyMock(pollJourney('Admin label'))
          ],
          withSliderBlock(initialJourney, 'Image Zoom')
        )
        const image = startDrag()
        await waitFor(() =>
          expect(cachedPoint(view)).toEqual({ focalLeft: 80, focalTop: 20 })
        )
        await view.notify()
        await waitFor(() =>
          expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
        )
        await waitFor(() =>
          expect(getPoint()).toHaveStyle({
            left: `${committedPoint.focalLeft ?? 50}%`,
            top: `${committedPoint.focalTop ?? 50}%`
          })
        )
        expect(cachedPoint(view)).toEqual(committedPoint)
        expect(hasUnsavedEditorDraft()).toBe(false)
        fireEvent(
          image,
          new MouseEvent('pointermove', {
            bubbles: true,
            buttons: 1,
            clientX: 90,
            clientY: 10
          })
        )
        endDrag(image)
        expect(getPoint()).toHaveStyle({
          left: `${committedPoint.focalLeft ?? 50}%`,
          top: `${committedPoint.focalTop ?? 50}%`
        })
        expect(view.operations).not.toContain('CoverImageBlockUpdate')
        await view.notify(laterAdminSave)
        expect(
          await screen.findByText('Admin label', { exact: true })
        ).toBeInTheDocument()
        expect(view.operations).not.toContain('CoverImageBlockUpdate')
      }
    )

    it.each(['Escape', 'pointercancel', 'no-op release'])(
      'clears the held marker on %s and allows a later Admin refresh',
      async (cancel) => {
        const view = await setup(
          [
            revisionMock(adminSave),
            journeyMock(pollJourney('Admin label')),
            positionsMock()
          ],
          withSliderBlock(initialJourney, 'Image Zoom')
        )
        const image = startDrag()
        expect(hasUnsavedEditorDraft()).toBe(true)
        if (cancel === 'Escape') fireEvent.keyDown(window, { key: 'Escape' })
        else if (cancel === 'pointercancel')
          fireEvent(image, new MouseEvent('pointercancel', { bubbles: true }))
        else {
          fireEvent(
            image,
            new MouseEvent('pointermove', {
              bubbles: true,
              clientX: 50,
              clientY: 50
            })
          )
          endDrag(image)
        }
        expect(hasUnsavedEditorDraft()).toBe(false)
        endDrag(image)
        expect(view.operations).not.toContain('CoverImageBlockUpdate')
        await view.notify(adminSave)
        expect(
          await screen.findByText('Admin label', { exact: true })
        ).toBeInTheDocument()
      }
    )
  })

  describe.each(['Spacer Height', 'Image Zoom'] as const)(
    '%s gesture',
    (control) => {
      const isSpacer = control === 'Spacer Height'
      const sliderValue = isSpacer ? '200' : '1.5'
      const savedValue = isSpacer ? '100' : '1'
      const dragX = isSpacer ? 47 : 50
      const operation = isSpacer
        ? 'SpacerSpacingUpdate'
        : 'CoverImageBlockUpdate'
      const adminSave = {
        revision: '0',
        currentRevision: '1',
        focusStepId: null,
        agentActive: false
      }
      const getSlider = () => screen.getByRole('slider')
      const startDrag = () => {
        if (isSpacer) {
          const options = screen.getByRole('button', { name: /Spacer Height/ })
          if (options.getAttribute('aria-expanded') === 'false')
            fireEvent.click(options)
        }
        startSliderDrag(getSlider().closest('.MuiSlider-root')!, dragX)
      }
      const endDrag = () =>
        fireEvent(
          document,
          new MouseEvent('pointerup', {
            bubbles: true,
            button: 0,
            clientX: dragX,
            clientY: 5
          })
        )

      it('preserves a held draft through a remote save until local save settlement', async () => {
        const savedJourney = withSliderBlock(
          pollJourney('Admin label'),
          control,
          isSpacer ? 300 : 180
        )
        const savedBlock = withSliderBlock(
          initialJourney,
          control,
          isSpacer ? 200 : 150
        ).blocks!.at(-1)!
        const saved = vi.fn(() => ({
          data: isSpacer
            ? { spacerBlockUpdate: savedBlock }
            : { imageBlockUpdate: savedBlock }
        }))
        const view = await setup(
          [
            revisionMock(adminSave),
            journeyMock(savedJourney),
            positionsMock(),
            {
              request: isSpacer
                ? {
                    query: SPACER_SPACING_UPDATE,
                    variables: { id: 'spacer', spacing: 200 }
                  }
                : {
                    query: COVER_IMAGE_BLOCK_UPDATE,
                    variables: {
                      id: 'image',
                      input: {
                        src: 'https://example.com/image.jpg',
                        scale: 150
                      }
                    }
                  },
              result: saved,
              delay: 400
            }
          ],
          withSliderBlock(initialJourney, control)
        )
        vi.mocked(getMutationActivity).mockImplementation((ids) =>
          view.activity.snapshot(ids)
        )
        vi.mocked(beginMutationActivityRead).mockImplementation(() =>
          view.activity.beginRead()
        )
        try {
          startDrag()
          expect(getSlider()).toHaveValue(sliderValue)
          await view.notify(adminSave)
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 100))
          })
          expect(getSlider()).toHaveValue(sliderValue)
          expect(view.operations).not.toContain('GetAdminJourney')
          expect(hasUnsavedEditorDraft()).toBe(true)
          expect(view.operations).not.toContain(operation)
          endDrag()
          expect(view.activity.snapshot().pending).toBe(1)
          expect(hasUnsavedEditorDraft()).toBe(false)
          await view.notify(adminSave)
          expect(view.operations).not.toContain('GetAdminJourney')
          await waitFor(() => expect(saved).toHaveBeenCalledOnce())
          expect(
            await screen.findByText('Admin label', { exact: true })
          ).toBeInTheDocument()
          await waitFor(() =>
            expect(getSlider()).toHaveValue(isSpacer ? '300' : '1.8')
          )
          expect(hasUnsavedEditorDraft()).toBe(false)
        } finally {
          view.unmount()
          vi.mocked(getMutationActivity).mockReturnValue({
            pending: 0,
            revision: 0,
            settled: 0
          })
        }
      })

      it('defers a snapshot when the drag starts during its read', async () => {
        const journey = withSliderBlock(
          freshJourney,
          control,
          isSpacer ? 300 : 180
        )
        const read = vi.fn(() => ({ data: { journey } }))
        const view = await setup(
          [
            revisionMock(adminSave),
            { ...journeyMock(journey, 200), result: read },
            positionsMock()
          ],
          withSliderBlock(initialJourney, control)
        )
        await view.notify(adminSave)
        await waitFor(() =>
          expect(view.operations).toContain('GetAdminJourney')
        )
        startDrag()
        await waitFor(() => expect(read).toHaveBeenCalledOnce())
        await waitFor(() =>
          expect(
            view.operations.filter((name) => name === 'AdminJourneyUpdate')
          ).toHaveLength(2)
        )
        expect(screen.getByTestId('graph')).toHaveTextContent(
          'Original heading'
        )
        expect(getSlider()).toHaveValue(sliderValue)
        expect(hasUnsavedEditorDraft()).toBe(true)
        expect(view.operations).not.toContain(operation)
      })

      it('cancels an unchanged draft on MCP refresh without saving on pointer release', async () => {
        const laterAdminSave = { ...notice, currentRevision: '3' }
        const view = await setup(
          [
            { ...revisionMock(), maxUsageCount: 2 },
            journeyMock(withSliderBlock(freshJourney, control)),
            positionsMock(),
            revisionMock(laterAdminSave),
            journeyMock(withSliderBlock(pollJourney('Admin label'), control))
          ],
          withSliderBlock(initialJourney, control)
        )
        startDrag()
        await view.notify()
        await waitFor(() =>
          expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
        )
        await waitFor(() => expect(getSlider()).toHaveValue(savedValue))
        expect(hasUnsavedEditorDraft()).toBe(false)
        fireEvent(
          document,
          new MouseEvent('pointermove', {
            bubbles: true,
            buttons: 1,
            clientX: 60,
            clientY: 5
          })
        )
        endDrag()
        expect(getSlider()).toHaveValue(savedValue)
        expect(view.operations).not.toContain(operation)
        await view.notify(laterAdminSave)
        expect(
          await screen.findByText('Admin label', { exact: true })
        ).toBeInTheDocument()
        expect(view.operations).not.toContain(operation)
      })
    }
  )

  it('preserves a Backdrop blur drag until release and save settlement', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const saved = vi.fn(() => ({
      data: {
        cardBlockUpdate: {
          __typename: 'CardBlock',
          id: 'card-a',
          backdropBlur: 10
        }
      }
    }))
    const view = await setup(
      [
        revisionMock(adminSave),
        journeyMock(withCardBlur(pollJourney('Admin label'), 10)),
        positionsMock(),
        {
          request: {
            query: CARD_BLOCK_BACKDROP_BLUR_UPDATE,
            variables: { id: 'card-a', input: { backdropBlur: 10 } }
          },
          result: saved,
          delay: 400
        }
      ],
      withCardBlur(initialJourney)
    )
    vi.mocked(getMutationActivity).mockImplementation((ids) =>
      view.activity.snapshot(ids)
    )
    vi.mocked(beginMutationActivityRead).mockImplementation(() =>
      view.activity.beginRead()
    )
    try {
      startBlurDrag()
      expect(
        screen.getByRole('slider', { name: 'Backdrop blur slider' })
      ).toHaveValue('40')
      await view.notify(adminSave)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      expect(
        screen.getByRole('slider', { name: 'Backdrop blur slider' })
      ).toHaveValue('40')
      expect(view.operations).not.toContain('GetAdminJourney')
      expect(hasUnsavedEditorDraft()).toBe(true)
      expect(view.operations).not.toContain('CardBlockBackdropBlurUpdate')

      endBlurDrag()
      expect(view.activity.snapshot().pending).toBe(1)
      expect(hasUnsavedEditorDraft()).toBe(false)
      await view.notify(adminSave)
      expect(view.operations).not.toContain('GetAdminJourney')
      await waitFor(() => expect(saved).toHaveBeenCalledOnce())
      expect(
        await screen.findByText('Admin label', { exact: true })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('slider', { name: 'Backdrop blur slider' })
      ).toHaveValue('40')
      expect(hasUnsavedEditorDraft()).toBe(false)
    } finally {
      view.unmount()
      vi.mocked(getMutationActivity).mockReturnValue({
        pending: 0,
        revision: 0,
        settled: 0
      })
    }
  })

  it('defers an Admin snapshot when a Backdrop blur drag starts during its read', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const read = vi.fn(() => ({
      data: { journey: withCardBlur(freshJourney) }
    }))
    const view = await setup(
      [
        revisionMock(adminSave),
        { ...journeyMock(withCardBlur(freshJourney), 200), result: read },
        positionsMock()
      ],
      withCardBlur(initialJourney)
    )
    await view.notify(adminSave)
    await waitFor(() => expect(view.operations).toContain('GetAdminJourney'))
    startBlurDrag()
    await waitFor(() => expect(read).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(
        view.operations.filter((name) => name === 'AdminJourneyUpdate')
      ).toHaveLength(2)
    )
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
    expect(
      screen.getByRole('slider', { name: 'Backdrop blur slider' })
    ).toHaveValue('40')
    expect(hasUnsavedEditorDraft()).toBe(true)
    expect(view.operations).not.toContain('CardBlockBackdropBlurUpdate')
  })

  it('cancels an unfinished Backdrop blur drag on MCP refresh without saving on release', async () => {
    const adminSave = { ...notice, currentRevision: '3' }
    const view = await setup(
      [
        { ...revisionMock(), maxUsageCount: 2 },
        journeyMock(withCardBlur(freshJourney)),
        positionsMock(),
        revisionMock(adminSave),
        journeyMock(withCardBlur(pollJourney('Admin label')))
      ],
      withCardBlur(initialJourney)
    )
    startBlurDrag()
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    await waitFor(() =>
      expect(
        screen.getByRole('slider', { name: 'Backdrop blur slider' })
      ).toHaveValue('80')
    )
    expect(hasUnsavedEditorDraft()).toBe(false)
    fireEvent(
      document,
      new MouseEvent('pointermove', {
        bubbles: true,
        buttons: 1,
        clientX: 60,
        clientY: 5
      })
    )
    endBlurDrag()
    expect(
      screen.getByRole('slider', { name: 'Backdrop blur slider' })
    ).toHaveValue('80')
    expect(view.operations).not.toContain('CardBlockBackdropBlurUpdate')
    await view.notify(adminSave)
    expect(
      await screen.findByText('Admin label', { exact: true })
    ).toBeInTheDocument()
    expect(view.operations).not.toContain('CardBlockBackdropBlurUpdate')
  })

  it.each(['Backdrop blur', 'Headline', 'Secondary Text'])(
    'cancels an unchanged %s draft on MCP refresh and allows later Admin refreshes',
    async (label) => {
      const adminSave = { ...notice, currentRevision: '3' }
      const view = await setup(
        [
          { ...revisionMock(), maxUsageCount: 2 },
          journeyMock(withCardBlur(freshJourney)),
          positionsMock(),
          revisionMock(adminSave),
          journeyMock(withCardBlur(pollJourney('Admin label')))
        ],
        withCardBlur(initialJourney)
      )
      const getInput = (): HTMLInputElement | HTMLTextAreaElement =>
        label === 'Backdrop blur'
          ? screen
              .getByTestId('BackdropBlurSlider')
              .querySelector('input:not([type="range"])')!
          : screen.getByRole('textbox', { name: label })
      const input = getInput()
      const savedValue = input.value
      act(() => input.focus())
      fireEvent.change(input, {
        target: {
          value: label === 'Backdrop blur' ? '45' : 'Uncommitted draft'
        }
      })
      expect(hasUnsavedEditorDraft()).toBe(true)
      await view.notify({
        revision: '0',
        currentRevision: '1',
        focusStepId: null,
        agentActive: false
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      expect(input).toHaveValue(
        label === 'Backdrop blur' ? '45' : 'Uncommitted draft'
      )
      expect(input).toHaveFocus()
      expect(view.operations).not.toContain('GetAdminJourney')
      await view.notify()
      await waitFor(() =>
        expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
      )
      expect(input).not.toHaveFocus()
      expect(getInput()).toHaveValue(savedValue)
      expect(hasUnsavedEditorDraft()).toBe(false)
      expect(view.operations).not.toContain('CardBlockBackdropBlurUpdate')
      expect(view.operations).not.toContain('JourneySeoTitleUpdate')
      expect(view.operations).not.toContain('JourneySeoDescriptionUpdate')
      await view.notify(adminSave)
      expect(
        await screen.findByText('Admin label', { exact: true })
      ).toBeInTheDocument()
      expect(screen.getByTestId('graph')).toHaveTextContent('Admin label')
    }
  )

  it.each([
    ['bgColorTextField', '#123456'],
    ['bgOpacityTextField', '75']
  ])(
    'cancels a typed Card Filter %s draft on MCP refresh and allows later Admin refreshes',
    async (field, draft) => {
      const adminSave = { ...notice, currentRevision: '3' }
      const view = await setup(
        [
          { ...revisionMock(), maxUsageCount: 2 },
          journeyMock(withCardColor(freshJourney)),
          positionsMock(),
          revisionMock(adminSave),
          journeyMock(withCardColor(pollJourney('Admin label')))
        ],
        withCardColor(initialJourney)
      )
      const input = screen.getByTestId(field).querySelector('input')!
      const savedValue = input.value
      act(() => input.focus())
      fireEvent.change(input, { target: { value: draft } })
      expect(hasUnsavedEditorDraft()).toBe(true)

      await view.notify()
      await waitFor(() =>
        expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
      )
      expect(input).not.toHaveFocus()
      expect(screen.getByTestId(field).querySelector('input')).toHaveValue(
        savedValue
      )
      expect(hasUnsavedEditorDraft()).toBe(false)
      expect(colorChange).not.toHaveBeenCalled()

      await view.notify(adminSave)
      expect(
        await screen.findByText('Admin label', { exact: true })
      ).toBeInTheDocument()
      expect(screen.getByTestId('graph')).toHaveTextContent('Admin label')
      expect(colorChange).not.toHaveBeenCalled()
    }
  )

  it.each(['Min', 'Max'] as const)(
    'preserves an uncommitted Multiselect %s until blur and save settlement',
    async (bound) => {
      const adminSave = {
        revision: '0',
        currentRevision: '1',
        focusStepId: null,
        agentActive: false
      }
      const clearedMin = bound === 'Min' ? null : 1
      const clearedMax = bound === 'Max' ? null : 3
      const mutationResult = vi.fn(() => ({
        data: {
          multiselectBlockUpdate: {
            __typename: 'MultiselectBlock',
            id: 'multiselect',
            parentBlockId: 'card-a',
            parentOrder: 1,
            min: clearedMin,
            max: clearedMax
          }
        }
      }))
      const view = await setup(
        [
          revisionMock(adminSave),
          {
            ...journeyMock(),
            result: () => ({
              data: {
                journey: multiselectJourney(
                  freshJourney,
                  mutationResult.mock.calls.length
                    ? clearedMin
                    : bound === 'Min'
                      ? 1
                      : 0,
                  mutationResult.mock.calls.length
                    ? bound === 'Min'
                      ? 2
                      : null
                    : bound === 'Min'
                      ? 2
                      : 3
                )
              }
            })
          },
          positionsMock(),
          {
            request: {
              query: MULTISELECT_BLOCK_UPDATE,
              variables: {
                id: 'multiselect',
                input: { min: clearedMin, max: clearedMax }
              }
            },
            result: mutationResult,
            delay: 400
          }
        ],
        multiselectJourney(initialJourney, 1, 3)
      )
      vi.mocked(getMutationActivity).mockImplementation((ids) =>
        view.activity.snapshot(ids)
      )
      vi.mocked(beginMutationActivityRead).mockImplementation(() =>
        view.activity.beginRead()
      )
      try {
        const input = screen.getByRole('spinbutton', {
          name: bound + ' selections'
        })
        act(() => input.focus())
        fireEvent.change(input, { target: { value: '' } })
        await view.notify(adminSave)
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100))
        })
        expect(input).toHaveValue(null)
        expect(input).toHaveFocus()
        expect(view.operations).not.toContain('GetAdminJourney')
        expect(hasUnsavedEditorDraft()).toBe(true)

        act(() => input.blur())
        expect(view.activity.snapshot().pending).toBe(1)
        expect(hasUnsavedEditorDraft()).toBe(false)
        await view.notify(adminSave)
        expect(view.operations).not.toContain('GetAdminJourney')

        await waitFor(() => expect(mutationResult).toHaveBeenCalledOnce())
        await waitFor(() =>
          expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
        )
        const applied = view.cache.readQuery<GetAdminJourney>({
          query: GET_ADMIN_JOURNEY,
          variables: { id: defaultJourney.id }
        })
        expect(
          applied?.journey.blocks?.find((block) => block.id === 'multiselect')
        ).toMatchObject({ [bound === 'Min' ? 'min' : 'max']: null })
      } finally {
        view.unmount()
        vi.mocked(getMutationActivity).mockReturnValue({
          pending: 0,
          revision: 0,
          settled: 0
        })
      }
    }
  )

  it('defers Admin refreshes during a Multiselect range gesture and resumes after a no-op release', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const view = await setup(
      [
        revisionMock(adminSave),
        journeyMock(multiselectJourney(freshJourney, 1, 2)),
        positionsMock()
      ],
      multiselectJourney(initialJourney, 1, 3)
    )
    const slider = screen
      .getByRole('slider', { name: 'Min selections' })
      .closest('.MuiSlider-root')!
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 300,
      top: 0,
      bottom: 10,
      width: 300,
      height: 10,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })
    fireEvent(
      slider,
      new MouseEvent('pointerdown', {
        bubbles: true,
        button: 0,
        clientX: 0,
        clientY: 5
      })
    )
    expect(
      screen.getByRole('spinbutton', { name: 'Min selections' })
    ).toHaveValue(0)
    expect(hasUnsavedEditorDraft()).toBe(true)
    await view.notify(adminSave)
    expect(view.operations).not.toContain('GetAdminJourney')
    fireEvent(
      document,
      new MouseEvent('pointermove', {
        bubbles: true,
        buttons: 1,
        clientX: 100,
        clientY: 5
      })
    )
    fireEvent(
      document,
      new MouseEvent('pointerup', {
        bubbles: true,
        button: 0,
        clientX: 100,
        clientY: 5
      })
    )
    expect(hasUnsavedEditorDraft()).toBe(false)
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(view.operations).not.toContain(
      'MultiselectBlockUpdate_SettingsPanel'
    )
  })

  it('cancels a Multiselect bound draft on an MCP refresh even when the bounds are unchanged', async () => {
    const view = await setup(
      [
        revisionMock(),
        journeyMock(multiselectJourney(freshJourney, 1, 3)),
        positionsMock()
      ],
      multiselectJourney(initialJourney, 1, 3)
    )
    const input = screen.getByRole('spinbutton', { name: 'Min selections' })
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '' } })
    expect(hasUnsavedEditorDraft()).toBe(true)
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(
      screen.getByRole('spinbutton', { name: 'Min selections' })
    ).toHaveValue(1)
    expect(hasUnsavedEditorDraft()).toBe(false)
    expect(view.operations).not.toContain(
      'MultiselectBlockUpdate_SettingsPanel'
    )
  })

  it.each([
    ['card', '#12345678'],
    ['typography', '#123456']
  ])(
    'preserves a queued %s picker edit until its save finishes',
    async (kind, localColor) => {
      const adminSave = {
        revision: '0',
        currentRevision: '1',
        focusStepId: null,
        agentActive: false
      }
      const withColor = (
        journey: GetAdminJourney['journey'],
        color: string
      ): GetAdminJourney['journey'] =>
        kind === 'card'
          ? withCardColor(journey, color)
          : {
              ...journey,
              blocks:
                journey.blocks?.map((block) => {
                  if (
                    kind === 'typography' &&
                    block.__typename === 'TypographyBlock'
                  )
                    return {
                      ...block,
                      settings: { __typename: 'TypographyBlockSettings', color }
                    }
                  return block
                }) ?? null
            }
      pickerChange.mockImplementation(() => {
        vi.mocked(getMutationActivity).mockReturnValue({
          pending: 1,
          revision: 0,
          settled: 0
        })
      })
      const view = await setup(
        [
          revisionMock(adminSave),
          journeyMock(withColor(freshJourney, '#000000')),
          positionsMock()
        ],
        withColor(initialJourney, '#FFFFFF')
      )
      vi.useFakeTimers()
      try {
        const picker = screen.getByTestId(kind + '-picker')
        fireEvent.click(picker)
        view.notifyNow(adminSave)
        await act(async () => {
          await vi.advanceTimersByTimeAsync(50)
        })

        expect(picker).toHaveTextContent(localColor)
        expect(pickerChange).not.toHaveBeenCalled()
        expect(view.operations).not.toContain('GetAdminJourney')

        await act(async () => {
          await vi.advanceTimersByTimeAsync(50)
        })
        expect(pickerChange).toHaveBeenCalledExactlyOnceWith(localColor)
        expect(hasUnsavedEditorDraft()).toBe(false)

        await act(async () => {
          await vi.advanceTimersByTimeAsync(250)
        })
        expect(view.operations).not.toContain('GetAdminJourney')

        vi.mocked(getMutationActivity).mockReturnValue({
          pending: 0,
          revision: 1,
          settled: 1
        })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(500)
        })
        expect(screen.getByTestId(kind + '-picker')).toHaveTextContent(
          '#000000'
        )
        expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
      } finally {
        view.unmount()
        vi.useRealTimers()
        pickerChange.mockReset()
        vi.mocked(getMutationActivity).mockReturnValue({
          pending: 0,
          revision: 0,
          settled: 0
        })
      }
    }
  )

  it('cancels a queued picker edit when editor drafts are deliberately discarded', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const view = render(
      <DebouncedHexColorPicker color="#FFFFFF" onChange={onChange} />
    )
    try {
      fireEvent.click(screen.getByTestId('HexColorPicker'))
      expect(hasUnsavedEditorDraft()).toBe(true)
      act(() => cancelEditorDrafts())
      expect(hasUnsavedEditorDraft()).toBe(false)
      expect(screen.getByTestId('HexColorPicker')).toHaveTextContent('#FFFFFF')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150)
      })
      expect(onChange).not.toHaveBeenCalled()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('clears and cancels a queued picker edit on unmount', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const view = render(
      <DebouncedHexColorPicker color="#FFFFFF" onChange={onChange} />
    )
    try {
      fireEvent.click(screen.getByTestId('HexColorPicker'))
      expect(hasUnsavedEditorDraft()).toBe(true)
      view.unmount()
      expect(hasUnsavedEditorDraft()).toBe(false)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150)
      })
      expect(onChange).not.toHaveBeenCalled()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('clears a canceled picker draft when its parent replaces the callback', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const replacementOnChange = vi.fn()
    const view = render(
      <DebouncedHexColorPicker color="#FFFFFF" onChange={onChange} />
    )
    try {
      fireEvent.click(screen.getByTestId('HexColorPicker'))
      expect(hasUnsavedEditorDraft()).toBe(true)
      view.rerender(
        <DebouncedHexColorPicker
          color="#000000"
          onChange={replacementOnChange}
        />
      )
      expect(hasUnsavedEditorDraft()).toBe(false)
      expect(screen.getByTestId('HexColorPicker')).toHaveTextContent('#000000')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150)
      })
      expect(onChange).not.toHaveBeenCalled()
      expect(replacementOnChange).not.toHaveBeenCalled()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('defers Admin snapshots while a card color draft is unsaved', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const view = await setup(
      [
        revisionMock(adminSave),
        journeyMock(withCardColor(freshJourney, '#000000')),
        positionsMock()
      ],
      withCardColor(initialJourney, '#FFFFFF')
    )
    const input = screen.getByDisplayValue('#FFFFFF')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '#123456' } })
    await view.notify(adminSave)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })

    expect(input).toHaveValue('#123456')
    expect(input).toHaveFocus()
    expect(view.operations).not.toContain('GetAdminJourney')

    fireEvent.change(input, { target: { value: '#FFFFFF' } })
    await waitFor(() => expect(input).toHaveValue('#000000'))
  })

  it.each([
    ['Headline', 'seoTitle'],
    ['Secondary Text', 'seoDescription']
  ] as const)(
    'defers Admin snapshots while the %s has an unsaved draft',
    async (label, field) => {
      const adminSave = {
        revision: '0',
        currentRevision: '1',
        focusStepId: null,
        agentActive: false
      }
      const view = await setup(
        [
          revisionMock(adminSave),
          journeyMock({ ...freshJourney, [field]: 'Remote value' }),
          positionsMock()
        ],
        { ...initialJourney, [field]: 'Saved value' }
      )
      const input = screen.getByRole('textbox', { name: label })
      act(() => input.focus())
      fireEvent.change(input, { target: { value: 'My unsaved draft' } })

      await view.notify(adminSave)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })

      expect(input).toHaveValue('My unsaved draft')
      expect(input).toHaveFocus()
      expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
      expect(view.operations).not.toContain('GetAdminJourney')

      fireEvent.change(input, { target: { value: 'Saved value' } })
      await waitFor(() => expect(input).toHaveValue('Remote value'))
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    }
  )

  it('refreshes Admin-only revisions without resetting history or closing an active input', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const view = await setup(
      [
        revisionMock(adminSave),
        journeyMock(pollJourney('Amigos')),
        positionsMock()
      ],
      pollJourney('Familia')
    )
    expect(screen.getByText('Familia', { exact: true })).toBeInTheDocument()
    const input = screen.getByLabelText('Local input')
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    act(() => input.focus())

    await view.notify(adminSave)

    expect(
      await screen.findByText('Amigos', { exact: true })
    ).toBeInTheDocument()
    expect(screen.getByTestId('graph')).toHaveTextContent('Amigos')
    expect(input).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    await view.notify({ ...adminSave, agentActive: true })
    expect(screen.getByRole('status')).toHaveTextContent('AI agent active')
    expect(
      view.operations.filter((name) => name === 'GetAdminJourney')
    ).toHaveLength(1)
  })

  it('defers an Admin snapshot when a draft starts during its read', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const remoteJourney = { ...freshJourney, seoTitle: 'Remote headline' }
    const view = await setup(
      [
        revisionMock(adminSave),
        journeyMock(remoteJourney, 150),
        positionsMock(),
        journeyMock(remoteJourney)
      ],
      { ...initialJourney, seoTitle: 'Saved headline' }
    )
    await view.notify(adminSave)
    await waitFor(() => expect(view.operations).toContain('GetAdminJourney'))
    const input = screen.getByRole('textbox', { name: 'Headline' })
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'Draft started during read' } })
    await waitFor(() =>
      expect(
        view.operations.filter((name) => name === 'AdminJourneyUpdate')
      ).toHaveLength(2)
    )

    expect(input).toHaveValue('Draft started during read')
    expect(input).toHaveFocus()
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')

    fireEvent.change(input, { target: { value: 'Saved headline' } })
    await waitFor(() => expect(input).toHaveValue('Remote headline'))
    expect(
      view.operations.filter((name) => name === 'GetAdminJourney')
    ).toHaveLength(2)
  })

  it('keeps an Admin snapshot off the cache until an open draft and its save finish', async () => {
    const adminSave = {
      revision: '0',
      currentRevision: '1',
      focusStepId: null,
      agentActive: false
    }
    const view = await setup([
      revisionMock(adminSave),
      journeyMock(),
      positionsMock()
    ])
    const input = screen.getByLabelText('Local input')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'My draft' } })
    await view.notify(adminSave)
    expect(input).toHaveFocus()
    expect(input).toHaveValue('My draft')
    expect(view.operations).not.toContain('GetAdminJourney')

    vi.mocked(getMutationActivity).mockReturnValue({
      pending: 1,
      revision: 1,
      settled: 0
    })
    act(() => input.blur())
    await waitFor(() => expect(submit).toHaveBeenCalledWith('My draft'))
    await view.notify(adminSave)
    expect(view.operations).not.toContain('GetAdminJourney')

    vi.mocked(getMutationActivity).mockReturnValue({
      pending: 0,
      revision: 1,
      settled: 1
    })
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
  })

  it('updates presence without content reload, history reset or draft cancellation and recovers on reconnect', async () => {
    const view = await setup([])
    const presence = {
      revision: '0',
      currentRevision: '0',
      focusStepId: null,
      agentActive: true
    }
    const input = screen.getByLabelText('Local input')
    fireEvent.change(input, { target: { value: 'Unsaved draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    input.focus()
    await view.notify(presence)
    expect(screen.getAllByText('AI agent active')).toHaveLength(1)
    expect(input).toHaveValue('Unsaved draft')
    expect(input).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    expect(view.operations).toEqual(['AdminJourneyUpdateSubscription'])
    await view.disconnect()
    expect(screen.getAllByText('AI agent active')).toHaveLength(1)
    await waitFor(
      () =>
        expect(
          view.operations.filter(
            (name) => name === 'AdminJourneyUpdateSubscription'
          )
        ).toHaveLength(2),
      { timeout: 4000 }
    )
    await view.notify(presence)
    expect(screen.getAllByText('AI agent active')).toHaveLength(1)
    await view.notify({ ...presence, agentActive: false })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(view.operations).toEqual([
      'AdminJourneyUpdateSubscription',
      'AdminJourneyUpdateSubscription'
    ])
  })

  it('expires retained activity within 30 seconds of a dropped SSE stream', async () => {
    const { SSELink } = await vi.importActual<
      typeof import('../apolloClient/apolloClient')
    >('../apolloClient/apolloClient')
    let dropStream: () => void = () => undefined
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            `event: next\ndata: ${JSON.stringify({
              data: {
                adminJourneyUpdate: {
                  ...notice,
                  revision: '0',
                  currentRevision: '0',
                  agentActive: true
                }
              }
            })}\n\n`
          )
        )
        dropStream = () => controller.error(new Error('stream disconnected'))
      }
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, body: stream })
      .mockRejectedValue(new Error('offline'))
    const cache = createCache()
    cache.writeQuery({
      query: GET_ADMIN_JOURNEY,
      variables: { id: defaultJourney.id },
      data: { journey: initialJourney }
    })
    const link = ApolloLink.split(
      (operation) => operation.operationType === 'subscription',
      new SSELink('http://localhost:4000'),
      new MockLink([
        {
          ...revisionMock({ ...notice, revision: '0', currentRevision: '0' }),
          delay: 0
        },
        journeyMock(initialJourney, 0),
        { ...positionsMock(), delay: 0 }
      ])
    )
    vi.mocked(getEditorSnapshotLink).mockReturnValue(undefined)
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const view = renderHook(
      () => useAdminJourneyQuery(defaultJourney.id, 'alice'),
      {
        wrapper: ({ children }) => (
          <MockedProvider cache={cache} link={link}>
            {children}
          </MockedProvider>
        )
      }
    )
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
      expect(view.result.current.agentActive).toBe(true)
      expect(fetchMock).toHaveBeenCalledOnce()
      await act(async () => dropStream())
      expect(view.result.current.agentActive).toBe(true)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999)
      })
      expect(fetchMock).toHaveBeenCalledOnce()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(27_999)
      })
      expect(view.result.current.agentActive).toBe(true)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(view.result.current.agentActive).toBe(false)
    } finally {
      view.unmount()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it.each(['error', 'complete'])(
    'expires retained activity after %s without extending it on repeated disconnects',
    async (kind) => {
      const view = await setup([])
      await view.notify({
        ...notice,
        revision: '0',
        currentRevision: '0',
        agentActive: true
      })
      vi.useFakeTimers()
      try {
        await view.endSubscription(
          kind === 'error' ? new Error('offline') : undefined
        )
        expect(screen.getByRole('status')).toHaveTextContent('AI agent active')
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000)
        })
        await view.endSubscription(new Error('still offline'))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(27_999)
        })
        expect(screen.getByRole('status')).toBeInTheDocument()
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1)
        })
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each(['transport', 'result'])(
    'clears retained activity immediately when the subscription denies access through %s',
    async (delivery) => {
      const view = await setup([])
      await view.notify({
        ...notice,
        revision: '0',
        currentRevision: '0',
        agentActive: true
      })
      vi.useFakeTimers()
      try {
        await view.endSubscription(new Error('offline'))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000)
        })
        if (delivery === 'result') await view.rejectNotice()
        else
          await view.endSubscription(
            new CombinedGraphQLErrors({
              errors: [
                new GraphQLError('user is not allowed to view journey', {
                  extensions: { code: 'FORBIDDEN' }
                })
              ]
            })
          )
        expect(screen.getByText('Request access')).toBeInTheDocument()
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each(['editor', 'journey'])(
    'clears retained activity on %s change',
    async (kind) => {
      const view = await setup([])
      await view.notify({
        ...notice,
        revision: '0',
        currentRevision: '0',
        agentActive: true
      })
      await view.disconnect()
      view.cache.writeQuery({
        query: GET_ADMIN_JOURNEY,
        variables: { id: 'another-journey' },
        data: { journey: { ...initialJourney, id: 'another-journey' } }
      })
      view.changeIdentity(
        kind === 'journey' ? 'another-journey' : defaultJourney.id,
        kind === 'editor' ? 'bob' : 'alice'
      )
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    }
  )

  it('suppresses blur-save throughout parent and canvas frame focus changes', () => {
    const frame = document.createElement('iframe')
    document.body.appendChild(frame)
    const frameDocument = frame.contentDocument!
    const input = frameDocument.createElement('input')
    frameDocument.body.appendChild(input)
    const save = vi.fn()
    input.addEventListener('focusout', save)
    input.focus()
    expect(document.activeElement).toBe(frame)
    vi.spyOn(frame, 'blur').mockImplementation(() => input.blur())
    try {
      cancelEditorDrafts()
      expect(save).not.toHaveBeenCalled()
      expect(frameDocument.activeElement).not.toBe(input)
    } finally {
      frame.remove()
    }
  })

  it('keeps initial route loading distinct from confirmed access denial', () => {
    const { result } = renderHook(
      () => useAdminJourneyQuery(undefined as unknown as string, 'alice'),
      { wrapper: MockedProvider }
    )
    expect(result.current.accessDenied).toBe(false)
  })

  beforeEach(() => {
    vi.mocked(getMutationActivity).mockReturnValue({
      pending: 0,
      revision: 0,
      settled: 0
    })
    submit.mockClear()
  })

  it('applies content and positions with pending saves, retains selection and pane, and clears history once', async () => {
    const view = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    vi.mocked(getMutationActivity).mockReturnValue({
      pending: 1,
      revision: 1,
      settled: 0
    })
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(screen.getByTestId('selection')).toHaveTextContent(
      'step-a heading-a 1 canvas'
    )
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    expect(
      view.cache.readQuery({
        query: GET_STEP_BLOCKS_WITH_POSITION,
        variables: { journeyIds: [defaultJourney.id] }
      })
    ).toMatchObject({
      blocks: [
        { id: 'step-a', x: 30 },
        { id: 'step-b', x: 80 }
      ]
    })
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    await view.notify()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    expect(
      view.operations.filter((name) => name === 'GetAdminJourney')
    ).toHaveLength(1)
  })

  it('abandons the same-field inline draft without dispatching its queued mutation and keeps the block selected', async () => {
    const view = await setup()
    const inline = await screen.findByRole('textbox', { name: '' })
    fireEvent.change(inline, { target: { value: 'Abandoned heading' } })
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(screen.queryByRole('textbox', { name: '' })).not.toBeInTheDocument()
    expect(inline).not.toHaveFocus()
    expect(screen.getByTestId('selection')).toHaveTextContent('heading-a')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 550))
    })
    expect(view.operations).not.toContain('TypographyBlockUpdateContent')
    expect(screen.getByTestId('graph')).not.toHaveTextContent(
      'Abandoned heading'
    )
    const editText = screen.getByRole('button', { name: 'Edit text' })
    fireEvent.keyDown(editText, { key: 'Enter' })
    expect(await screen.findByRole('textbox', { name: '' })).toHaveValue(
      'MCP heading'
    )
  })

  it('discards a focused blur-save form without submitting its draft', async () => {
    const view = await setup()
    const input = screen.getByRole('textbox', { name: 'Local input' })
    input.focus()
    fireEvent.change(input, { target: { value: 'Unsaved form' } })
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(submit).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Local input' })).toHaveValue(
      'Saved'
    )
    expect(input).not.toHaveFocus()
  })

  it('falls back when the selected block and Card are removed', async () => {
    const view = await setup([
      revisionMock(),
      journeyMock({
        ...freshJourney,
        blocks: freshJourney.blocks!.filter(({ id }) =>
          ['step-b', 'card-b'].includes(id)
        )
      }),
      positionsMock()
    ])
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('selection')).toHaveTextContent(
        'step-b step-b 1 canvas'
      )
    )
  })

  it('retains the active draft and history after a failed read, then retries automatically', async () => {
    const view = await setup([
      revisionMock(),
      {
        request: {
          query: GET_ADMIN_JOURNEY,
          variables: { id: defaultJourney.id }
        },
        error: new Error('offline')
      },
      positionsMock(),
      journeyMock()
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    const input = screen.getByRole('textbox', { name: 'Local input' })
    input.focus()
    fireEvent.change(input, { target: { value: 'Keep this draft' } })
    await view.notify()
    await waitFor(() =>
      expect(
        view.operations.filter((name) => name === 'AdminJourneyUpdate')
      ).toHaveLength(1)
    )
    expect(input).toHaveFocus()
    expect(input).toHaveValue('Keep this draft')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
    await waitFor(
      () =>
        expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading'),
      { timeout: 5000 }
    )
    expect(submit).not.toHaveBeenCalled()
  })

  it('uses the permission-denied path and ends delivery after settled access loss', async () => {
    const view = await setup([
      {
        request: {
          query: ADMIN_JOURNEY_UPDATE,
          variables: { journeyId: defaultJourney.id }
        },
        result: {
          errors: [
            new GraphQLError('user is not allowed to view journey', {
              extensions: { code: 'FORBIDDEN' }
            })
          ]
        }
      }
    ])
    await view.notify()
    expect(await screen.findByText('Request access')).toBeInTheDocument()
    expect(view.disposed).toHaveBeenCalledOnce()
  })

  it('coalesces a newer notice during an older read and never applies the older snapshot', async () => {
    const latest = { ...notice, revision: '3', currentRevision: '3' }
    const view = await setup([
      { ...revisionMock(), maxUsageCount: 1 },
      journeyMock(freshJourney, 60),
      positionsMock(),
      revisionMock(latest),
      journeyMock({
        ...freshJourney,
        blocks: freshJourney.blocks!.map((block) =>
          block.__typename === 'TypographyBlock'
            ? { ...block, content: 'Newest agent heading' }
            : block
        )
      })
    ])
    await view.notify()
    await view.notify(latest)
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent(
        'Newest agent heading'
      )
    )
    expect(screen.getByTestId('graph')).not.toHaveTextContent('MCP heading')
    expect(
      view.operations.filter((name) => name === 'GetAdminJourney')
    ).toHaveLength(2)
  })

  it('refetches when an Admin save is settled during the snapshot read', async () => {
    const first = { ...notice, revision: '0', focusStepId: null }
    const second = { ...first, currentRevision: '3' }
    const view = await setup([
      { ...revisionMock(first), maxUsageCount: 1 },
      journeyMock(freshJourney, 80),
      positionsMock(),
      revisionMock(second),
      journeyMock({ ...freshJourney, title: 'Later Admin save' })
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Local command' }))
    await view.notify(first)
    await waitFor(() => expect(view.operations).toContain('GetAdminJourney'))
    vi.mocked(getMutationActivity).mockReturnValue({
      pending: 0,
      revision: 2,
      settled: 1
    })
    await waitFor(() =>
      expect(
        view.operations.filter((name) => name === 'GetAdminJourney')
      ).toHaveLength(2)
    )
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(
      view.cache.readQuery({
        query: GET_ADMIN_JOURNEY,
        variables: { id: defaultJourney.id }
      })
    ).toMatchObject({ journey: { title: 'Later Admin save' } })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
  })

  it('reconnects and catches up from the latest recovered notice', async () => {
    const view = await setup()
    await view.disconnect()
    await waitFor(
      () =>
        expect(
          view.operations.filter(
            (name) => name === 'AdminJourneyUpdateSubscription'
          )
        ).toHaveLength(2),
      { timeout: 4000 }
    )
    await view.notify()
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    view.unmount()
    expect(view.disposed).toHaveBeenCalledTimes(2)
  })

  it('shows a failure banner after persistent failures and Try again reloads in place', async () => {
    const failure: MockLink.MockedResponse = {
      request: {
        query: GET_ADMIN_JOURNEY,
        variables: { id: defaultJourney.id }
      },
      error: new Error('offline'),
      maxUsageCount: 2
    }
    const view = await setup([
      revisionMock(),
      failure,
      positionsMock(),
      journeyMock()
    ])
    await view.notify()
    const retry = await screen.findByRole(
      'button',
      { name: 'Try again' },
      { timeout: 5000 }
    )
    expect(screen.getByTestId('graph')).toHaveTextContent('Original heading')
    fireEvent.click(retry)
    await waitFor(() =>
      expect(screen.getByTestId('graph')).toHaveTextContent('MCP heading')
    )
    expect(
      screen.queryByRole('button', { name: 'Try again' })
    ).not.toBeInTheDocument()
  })
})

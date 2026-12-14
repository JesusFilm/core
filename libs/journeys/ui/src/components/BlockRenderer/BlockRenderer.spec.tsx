import { MockedProvider } from '@apollo/client/testing/react'
import { render, waitFor } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'
import { v4 as uuidv4 } from 'uuid'
import { type MockedFunction } from 'vitest'

import { VideoBlockSource } from '../../../__generated__/globalTypes'
import { TreeBlock, blockHistoryVar, treeBlocksVar } from '../../libs/block'
import {
  BlockFields_MultiselectBlock as MultiselectBlock,
  BlockFields_MultiselectOptionBlock as MultiselectOptionBlock
} from '../../libs/block/__generated__/BlockFields'
import { RadioOptionFields } from '../RadioOption/__generated__/RadioOptionFields'
import { RadioQuestionFields } from '../RadioQuestion/__generated__/RadioQuestionFields'
import { STEP_VIEW_EVENT_CREATE } from '../Step/Step'

import { BlockRenderer } from './BlockRenderer'

vi.mock('uuid', () => ({
  __esModule: true,
  v4: vi.fn()
}))

const mockUuidv4 = uuidv4 as MockedFunction<typeof uuidv4>

describe('BlockRenderer', () => {
  const stepViewEventResult = vi.fn(() => ({
    data: {
      stepViewEventCreate: {
        id: 'uuid',
        __typename: 'StepViewEvent'
      }
    }
  }))

  const mocks = [
    {
      request: {
        query: STEP_VIEW_EVENT_CREATE,
        variables: {
          input: {
            id: 'uuid',
            blockId: 'step',
            value: 'Step {{number}}'
          }
        }
      },
      result: stepViewEventResult
    }
  ]

  it('should render Button', async () => {
    const block: TreeBlock = {
      __typename: 'ButtonBlock',
      id: 'button',
      parentBlockId: 'question',
      parentOrder: 0,
      label: 'Click to continue',
      buttonVariant: null,
      buttonColor: null,
      size: null,
      startIconId: null,
      endIconId: null,
      submitEnabled: null,
      action: null,
      children: [],
      settings: null,
      eventLabel: null
    }
    const { getByText } = render(
      <MockedProvider>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() =>
      expect(getByText('Click to continue')).toBeInTheDocument()
    )
  })

  it('should render Button with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'ButtonBlock',
      id: 'button',
      parentBlockId: 'question',
      parentOrder: 0,
      label: 'Click to continue',
      buttonVariant: null,
      buttonColor: null,
      size: null,
      startIconId: null,
      endIconId: null,
      submitEnabled: null,
      action: null,
      children: [],
      settings: null,
      eventLabel: null
    }
    const { getByTestId, getByText } = render(
      <MockedProvider>
        <BlockRenderer
          block={block}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            ButtonWrapper: ({ children }) => (
              <div data-testid="button-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('button-wrapper')
    expect(getByTestId('button-wrapper')).toContainElement(
      getByText('Click to continue')
    )
  })

  it('should render Card', async () => {
    const block: TreeBlock = {
      __typename: 'CardBlock',
      id: 'card',
      parentBlockId: null,
      backgroundColor: null,
      coverBlockId: null,
      parentOrder: 0,
      themeMode: null,
      themeName: null,
      fullscreen: false,
      backdropBlur: null,
      eventLabel: null,
      children: [
        {
          id: 'typographyBlockId1',
          __typename: 'TypographyBlock',
          parentBlockId: null,
          parentOrder: 0,
          align: null,
          color: null,
          content: 'How did we get here?',
          variant: null,
          children: [],
          settings: {
            __typename: 'TypographyBlockSettings',
            color: null
          }
        }
      ],
      showAssistant: null,
      expandChatByDefault: null
    }
    const { getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() =>
      expect(getByText('How did we get here?')).toBeInTheDocument()
    )
  })

  it('should render Card with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'CardBlock',
      id: 'card',
      parentBlockId: null,
      backgroundColor: null,
      coverBlockId: null,
      parentOrder: 0,
      themeMode: null,
      themeName: null,
      fullscreen: false,
      backdropBlur: null,
      eventLabel: null,
      children: [
        {
          id: 'typographyBlockId1',
          __typename: 'TypographyBlock',
          parentBlockId: null,
          parentOrder: 0,
          align: null,
          color: null,
          content: 'How did we get here?',
          variant: null,
          children: [],
          settings: {
            __typename: 'TypographyBlockSettings',
            color: null
          }
        }
      ],
      showAssistant: null,
      expandChatByDefault: null
    }
    const { getByTestId, getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={block}
          wrappers={{
            Wrapper: ({ block, children }) => (
              <div data-testid={`general-wrapper-${block.__typename}`}>
                {children}
              </div>
            ),
            CardWrapper: ({ children }) => (
              <div data-testid="card-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper-CardBlock').children[0].getAttribute(
        'data-testid'
      )
    ).toBe('card-wrapper')
    expect(getByTestId('card-wrapper')).toContainElement(
      getByText('How did we get here?')
    )
  })

  it('should render Image', async () => {
    const block: TreeBlock = {
      __typename: 'ImageBlock',
      id: 'main',
      src: 'https://source.unsplash.com/random/1920x1080',
      alt: 'random image from unsplash',
      width: 1920,
      height: 1080,
      parentBlockId: null,
      parentOrder: 0,
      blurhash: 'L9AS}j^-0dVC4Tq[=~PATeXSV?aL',
      scale: null,
      focalLeft: 50,
      focalTop: 50,
      customizable: null,
      children: []
    }
    const { getByRole } = render(<BlockRenderer block={block} />)
    await waitFor(() =>
      expect(getByRole('img')).toHaveAttribute(
        'alt',
        'random image from unsplash'
      )
    )
  })

  it('should render Image with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'ImageBlock',
      id: 'main',
      src: 'https://source.unsplash.com/random/1920x1080',
      alt: 'random image from unsplash',
      width: 1920,
      height: 1080,
      parentBlockId: null,
      parentOrder: 0,
      blurhash: 'L9AS}j^-0dVC4Tq[=~PATeXSV?aL',
      scale: null,
      focalLeft: 50,
      focalTop: 50,
      customizable: null,
      children: []
    }
    const { getByTestId, getByRole } = render(
      <BlockRenderer
        block={block}
        wrappers={{
          Wrapper: ({ children }) => (
            <div data-testid="general-wrapper">{children}</div>
          ),
          ImageWrapper: ({ children }) => (
            <div data-testid="image-wrapper">{children}</div>
          )
        }}
      />
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('image-wrapper')
    expect(getByTestId('image-wrapper')).toContainElement(
      getByRole('img', { name: 'random image from unsplash' })
    )
  })

  it('should render RadioOption', async () => {
    const block: TreeBlock = {
      __typename: 'RadioOptionBlock',
      id: 'main',
      parentBlockId: null,
      parentOrder: 0,
      label: 'radio option',
      action: null,
      pollOptionImageBlockId: null,
      children: [],
      eventLabel: null
    }
    const { getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() => expect(getByText('radio option')).toBeInTheDocument())
  })

  it('should render RadioOption with general wrapper and specific wrapper', async () => {
    const block: TreeBlock = {
      __typename: 'RadioOptionBlock',
      id: 'main',
      parentBlockId: null,
      parentOrder: 0,
      label: 'radio option',
      action: null,
      pollOptionImageBlockId: null,
      children: [],
      eventLabel: null
    }
    const { getByTestId, getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={block}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            RadioOptionWrapper: ({ children }) => (
              <div data-testid="radio-option-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('radio-option-wrapper')
    await waitFor(() => expect(getByText('radio option')).toBeInTheDocument())
    expect(getByTestId('radio-option-wrapper')).toContainElement(
      getByText('radio option')
    )
  })

  it('should render RadioOption with gridView', async () => {
    const block: TreeBlock = {
      __typename: 'RadioOptionBlock',
      id: 'main',
      parentBlockId: null,
      parentOrder: 0,
      label: 'radio option',
      action: null,
      pollOptionImageBlockId: null,
      children: [],
      eventLabel: null
    }
    const { getByTestId, getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={{ ...block, gridView: true }}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            RadioOptionWrapper: ({ children }) => (
              <div data-testid="radio-option-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('radio-option-wrapper')
    await waitFor(() => expect(getByText('radio option')).toBeInTheDocument())
    expect(getByTestId('radio-option-wrapper')).toContainElement(
      getByText('radio option')
    )
  })

  it('should render RadioQuestion', async () => {
    const option: TreeBlock<RadioOptionFields> = {
      __typename: 'RadioOptionBlock',
      id: 'main',
      parentBlockId: null,
      parentOrder: 0,
      label: 'radio option 1',
      action: null,
      pollOptionImageBlockId: null,
      children: [],
      eventLabel: null
    }

    const block: TreeBlock<RadioQuestionFields> = {
      __typename: 'RadioQuestionBlock',
      id: 'main',
      parentBlockId: null,
      parentOrder: 0,
      gridView: false,
      children: [option, { ...option, label: 'radio option 2' }]
    }
    const { getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() => expect(getByText('radio option 1')).toBeInTheDocument())
    expect(getByText('radio option 2')).toBeInTheDocument()
  })

  it('should render RadioQuestion with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'RadioQuestionBlock',
      id: 'main',
      parentBlockId: null,
      parentOrder: 0,
      gridView: false,
      children: []
    }
    const { getByTestId, getByRole } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={{ ...block }}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            RadioQuestionWrapper: ({ children }) => (
              <div data-testid="radio-question-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('radio-question-wrapper')

    const buttonGroup = getByRole('group')
    expect(buttonGroup).toHaveClass(
      'MuiButtonGroup-contained MuiButtonGroup-vertical'
    )
    expect(getByTestId('radio-question-wrapper')).toContainElement(buttonGroup)
  })

  it('should render MultiselectOption', async () => {
    const block: TreeBlock = {
      __typename: 'MultiselectOptionBlock',
      id: 'multiOption',
      parentBlockId: null,
      parentOrder: 0,
      label: 'multi option',
      children: []
    }
    const { getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() => expect(getByText('multi option')).toBeInTheDocument())
  })

  it('should render MultiselectOption with general wrapper and specific wrapper', async () => {
    const block: TreeBlock = {
      __typename: 'MultiselectOptionBlock',
      id: 'multiOption',
      parentBlockId: null,
      parentOrder: 0,
      label: 'multi option',
      children: []
    }
    const { getByTestId, getByText } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={block}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            MultiselectOptionWrapper: ({ children }) => (
              <div data-testid="multiselect-option-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('multiselect-option-wrapper')
    await waitFor(() => expect(getByText('multi option')).toBeInTheDocument())
    expect(getByTestId('multiselect-option-wrapper')).toContainElement(
      getByText('multi option')
    )
  })

  it('should render Multiselect', async () => {
    const option: TreeBlock<MultiselectOptionBlock> = {
      __typename: 'MultiselectOptionBlock',
      id: 'option1',
      parentBlockId: 'multi',
      parentOrder: 0,
      label: 'multi option 1',
      children: []
    }
    const block: TreeBlock<MultiselectBlock> = {
      __typename: 'MultiselectBlock',
      id: 'multi',
      parentBlockId: null,
      parentOrder: 0,
      min: 0,
      max: 2,
      children: [option, { ...option, id: 'option2', label: 'multi option 2' }]
    }
    const { getByText } = render(
      <MockedProvider mocks={[]}>
        <SnackbarProvider>
          <BlockRenderer block={block} />
        </SnackbarProvider>
      </MockedProvider>
    )
    await waitFor(() => expect(getByText('multi option 1')).toBeInTheDocument())
    expect(getByText('multi option 2')).toBeInTheDocument()
  })

  it('should render Multiselect with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'MultiselectBlock',
      id: 'multi',
      parentBlockId: null,
      parentOrder: 0,
      min: 0,
      max: 2,
      children: []
    }
    const { getByTestId, getByRole } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={{ ...block }}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            MultiselectWrapper: ({ children }) => (
              <div data-testid="multiselect-question-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('multiselect-question-wrapper')

    const buttonGroup = getByRole('group')
    expect(buttonGroup).toHaveClass(
      'MuiButtonGroup-contained MuiButtonGroup-vertical'
    )
    expect(getByTestId('multiselect-question-wrapper')).toContainElement(
      buttonGroup
    )
  })

  it('should render SignUp', async () => {
    const block: TreeBlock = {
      __typename: 'SignUpBlock',
      id: 'signUp',
      parentBlockId: null,
      parentOrder: 0,
      submitLabel: null,
      submitIconId: null,
      action: null,
      children: []
    }
    const { getByLabelText } = render(
      <MockedProvider mocks={[]}>
        <SnackbarProvider>
          <BlockRenderer block={block} />
        </SnackbarProvider>
      </MockedProvider>
    )
    await waitFor(() => expect(getByLabelText('Name')).toBeInTheDocument())
    expect(getByLabelText('Email')).toBeInTheDocument()
  })

  it('should render SignUp with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'SignUpBlock',
      id: 'signUp',
      parentBlockId: null,
      parentOrder: 0,
      submitLabel: null,
      submitIconId: null,
      action: null,
      children: []
    }
    const { getByTestId, getByLabelText } = render(
      <MockedProvider mocks={[]}>
        <SnackbarProvider>
          <BlockRenderer
            block={block}
            wrappers={{
              Wrapper: ({ children }) => (
                <div data-testid="general-wrapper">{children}</div>
              ),
              SignUpWrapper: ({ children }) => (
                <div data-testid="sign-up-wrapper">{children}</div>
              )
            }}
          />
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('sign-up-wrapper')
    expect(getByTestId('sign-up-wrapper')).toContainElement(
      getByLabelText('Name')
    )
    expect(getByTestId('sign-up-wrapper')).toContainElement(
      getByLabelText('Email')
    )
  })

  it('should render Step', async () => {
    mockUuidv4.mockReturnValueOnce('uuid')
    const block: TreeBlock = {
      __typename: 'StepBlock',
      id: 'step',
      parentBlockId: null,
      nextBlockId: null,
      parentOrder: 0,
      locked: false,
      slug: null,
      children: [
        {
          __typename: 'ButtonBlock',
          id: 'button',
          parentBlockId: 'question',
          parentOrder: 0,
          label: 'Click to continue',
          buttonVariant: null,
          buttonColor: null,
          size: null,
          startIconId: null,
          endIconId: null,
          submitEnabled: null,
          action: null,
          children: [],
          settings: null,
          eventLabel: null
        }
      ]
    }
    treeBlocksVar([block])
    blockHistoryVar([block])
    const { getByText } = render(
      <MockedProvider mocks={mocks}>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() => expect(stepViewEventResult).toHaveBeenCalled())
    expect(getByText('Click to continue')).toBeInTheDocument()
  })

  it('should render Step with general wrapper and specific wrapper', async () => {
    mockUuidv4.mockReturnValueOnce('uuid')
    const block: TreeBlock = {
      __typename: 'StepBlock',
      id: 'step',
      parentBlockId: null,
      nextBlockId: null,
      parentOrder: 0,
      locked: false,
      slug: null,
      children: [
        {
          __typename: 'ButtonBlock',
          id: 'button',
          parentBlockId: 'question',
          parentOrder: 0,
          label: 'Click to continue',
          buttonVariant: null,
          buttonColor: null,
          size: null,
          startIconId: null,
          endIconId: null,
          submitEnabled: null,
          action: null,
          children: [],
          settings: null,
          eventLabel: null
        }
      ]
    }
    treeBlocksVar([block])
    blockHistoryVar([block])
    const { getByTestId, getByText } = render(
      <MockedProvider mocks={mocks}>
        <BlockRenderer
          block={block}
          wrappers={{
            Wrapper: ({ block, children }) => (
              <div data-testid={`general-wrapper-${block.__typename}`}>
                {children}
              </div>
            ),
            StepWrapper: ({ children }) => (
              <div data-testid="step-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper-StepBlock').children[0].getAttribute(
        'data-testid'
      )
    ).toBe('step-wrapper')
    await waitFor(() => expect(stepViewEventResult).toHaveBeenCalled())
    expect(getByTestId('step-wrapper')).toContainElement(
      getByText('Click to continue')
    )
  })

  it('should render Typography', () => {
    const block: TreeBlock = {
      id: 'typographyBlockId1',
      __typename: 'TypographyBlock',
      parentBlockId: null,
      parentOrder: 0,
      align: null,
      color: null,
      content: 'How did we get here?',
      variant: null,
      children: [],
      settings: {
        __typename: 'TypographyBlockSettings',
        color: null
      }
    }
    const { getByText } = render(<BlockRenderer block={block} />)
    expect(getByText('How did we get here?')).toBeInTheDocument()
  })

  it('should render Typography with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      id: 'typographyBlockId1',
      __typename: 'TypographyBlock',
      parentBlockId: null,
      parentOrder: 0,
      align: null,
      color: null,
      content: 'How did we get here?',
      variant: null,
      children: [],
      settings: {
        __typename: 'TypographyBlockSettings',
        color: null
      }
    }
    const { getByTestId } = render(
      <BlockRenderer
        block={block}
        wrappers={{
          Wrapper: ({ children }) => (
            <div data-testid="general-wrapper">{children}</div>
          ),
          TypographyWrapper: ({ children }) => (
            <div data-testid="typography-wrapper">{children}</div>
          )
        }}
      />
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('typography-wrapper')
    expect(getByTestId('typography-wrapper')).toHaveTextContent(
      'How did we get here?'
    )
  })

  it('should render Video', async () => {
    const block: TreeBlock = {
      __typename: 'VideoBlock',
      id: 'main',
      videoId: '2_0-FallingPlates',
      videoVariantLanguageId: '529',
      source: VideoBlockSource.internal,
      title: null,
      description: null,
      duration: null,
      image: null,
      objectFit: null,
      subtitleLanguage: null,
      showGeneratedSubtitles: null,
      eventLabel: null,
      endEventLabel: null,
      mediaVideo: {
        __typename: 'Video',
        id: '2_0-FallingPlates',
        title: [
          {
            __typename: 'VideoTitle',
            value: 'FallingPlates'
          }
        ],
        images: [
          {
            __typename: 'CloudflareImage',
            mobileCinematicHigh:
              'https://imagedelivery.net/tMY86qEHFACTO8_0kAeRFA/2_0-FallingPlates.mobileCinematicHigh.jpg/f=jpg,w=1280,h=600,q=95'
          }
        ],
        variant: {
          __typename: 'VideoVariant',
          id: '2_0-FallingPlates-529',
          hls: 'https://arc.gt/hls/2_0-FallingPlates/529',
          language: {
            __typename: 'Language',
            id: '529',
            name: [
              { __typename: 'LanguageName', value: 'English', primary: true }
            ]
          }
        }
      },
      autoplay: false,
      muted: false,
      endAt: null,
      startAt: null,
      parentBlockId: 'step',
      posterBlockId: null,
      parentOrder: 0,
      fullsize: null,
      action: null,
      customizable: null,
      notes: null,
      children: []
    }
    const { getByTestId } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer block={block} />
      </MockedProvider>
    )
    await waitFor(() =>
      expect(getByTestId('JourneysVideo-main')).toBeInTheDocument()
    )
  })

  it('should render Video with general wrapper and specific wrapper', () => {
    const block: TreeBlock = {
      __typename: 'VideoBlock',
      id: 'main',
      videoId: '2_0-FallingPlates',
      videoVariantLanguageId: '529',
      source: VideoBlockSource.internal,
      title: null,
      description: null,
      duration: null,
      image: null,
      objectFit: null,
      subtitleLanguage: null,
      showGeneratedSubtitles: null,
      eventLabel: null,
      endEventLabel: null,
      mediaVideo: {
        __typename: 'Video',
        id: '2_0-FallingPlates',
        title: [
          {
            __typename: 'VideoTitle',
            value: 'FallingPlates'
          }
        ],
        images: [
          {
            __typename: 'CloudflareImage',
            mobileCinematicHigh:
              'https://imagedelivery.net/tMY86qEHFACTO8_0kAeRFA/2_0-FallingPlates.mobileCinematicHigh.jpg/f=jpg,w=1280,h=600,q=95'
          }
        ],
        variant: {
          __typename: 'VideoVariant',
          id: '2_0-FallingPlates-529',
          hls: 'https://arc.gt/hls/2_0-FallingPlates/529',
          language: {
            __typename: 'Language',
            id: '529',
            name: [
              { __typename: 'LanguageName', value: 'English', primary: true }
            ]
          }
        }
      },
      autoplay: false,
      muted: false,
      endAt: null,
      startAt: null,
      parentBlockId: null,
      posterBlockId: null,
      fullsize: null,
      action: null,
      parentOrder: 0,
      customizable: null,
      notes: null,
      children: []
    }
    const { getByTestId } = render(
      <MockedProvider mocks={[]}>
        <BlockRenderer
          block={block}
          wrappers={{
            Wrapper: ({ children }) => (
              <div data-testid="general-wrapper">{children}</div>
            ),
            VideoWrapper: ({ children }) => (
              <div data-testid="video-wrapper">{children}</div>
            )
          }}
        />
      </MockedProvider>
    )
    expect(
      getByTestId('general-wrapper').children[0].getAttribute('data-testid')
    ).toBe('video-wrapper')
    expect(getByTestId('video-wrapper')).toContainElement(
      getByTestId('JourneysVideo-main')
    )
  })
})

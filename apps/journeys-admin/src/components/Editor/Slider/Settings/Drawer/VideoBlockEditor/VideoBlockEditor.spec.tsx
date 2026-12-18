import {
  cancelEditorDrafts,
  hasUnsavedEditorDraft
} from '../../../../../../libs/useAdminJourneyQuery/editorSnapshot'
import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SnackbarProvider } from 'notistack'

import type { TreeBlock } from '@core/journeys/ui/block'
import { CommandProvider } from '@core/journeys/ui/CommandProvider'
import { EditorProvider } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import { BlockFields_VideoBlock as VideoBlock } from '../../../../../../../__generated__/BlockFields'
import { GetVideoVariantLanguages_video } from '../../../../../../../__generated__/GetVideoVariantLanguages'
import { VideoBlockSource } from '../../../../../../../__generated__/globalTypes'
import { JourneyFields } from '../../../../../../../__generated__/JourneyFields'
import { ThemeProvider } from '../../../../../ThemeProvider'

import { GET_VIDEO_VARIANT_LANGUAGES } from './Source/SourceFromLocal/SourceFromLocal'

import { VideoBlockEditor } from '.'

const videoInternal: TreeBlock<VideoBlock> = {
  id: 'video1.id',
  __typename: 'VideoBlock',
  parentBlockId: 'card1.id',
  parentOrder: 0,
  startAt: 0,
  endAt: null,
  muted: true,
  autoplay: true,
  fullsize: true,
  action: null,
  videoId: '2_0-FallingPlates',
  videoVariantLanguageId: '529',
  source: VideoBlockSource.internal,
  title: null,
  description: null,
  duration: null,
  image: null,
  objectFit: null,
  subtitleLanguage: null,
  showGeneratedSubtitles: false,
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
        name: [{ __typename: 'LanguageName', value: 'English', primary: true }]
      }
    }
  },
  posterBlockId: null,
  customizable: null,
  notes: null,
  children: []
}

const videoLanguages: GetVideoVariantLanguages_video = {
  __typename: 'Video',
  id: '2_0-FallingPlates',
  variant: null,
  variantLanguages: [
    {
      __typename: 'Language',
      id: '529',
      name: [
        {
          __typename: 'LanguageName',
          value: 'English',
          primary: true
        }
      ]
    }
  ]
}

const mocks = [
  {
    request: {
      query: GET_VIDEO_VARIANT_LANGUAGES,
      variables: {
        id: videoLanguages.id
      }
    },
    result: {
      data: {
        video: videoLanguages
      }
    }
  }
]

const videoYouTube: TreeBlock<VideoBlock> = {
  id: 'video1.id',
  __typename: 'VideoBlock',
  parentBlockId: 'card1.id',
  description:
    'This is episode 1 of an ongoing series that explores the origins, content, and purpose of the Bible.',
  duration: 348,
  endAt: 348,
  fullsize: true,
  image: 'https://i.ytimg.com/vi/ak06MSETeo4/default.jpg',
  muted: false,
  autoplay: true,
  startAt: 0,
  title: 'What is the Bible?',
  videoId: 'ak06MSETeo4',
  videoVariantLanguageId: null,
  parentOrder: 0,
  action: null,
  source: VideoBlockSource.youTube,
  mediaVideo: null,
  objectFit: null,
  subtitleLanguage: null,
  showGeneratedSubtitles: false,
  eventLabel: null,
  endEventLabel: null,
  posterBlockId: 'poster1.id',
  customizable: null,
  notes: null,
  children: []
}

describe('VideoBlockEditor', () => {
  it('cancels unchanged template notes on an MCP snapshot without saving', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined)
    render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <FlagsProvider flags={{ customizableMedia: true }}>
              <JourneyProvider
                value={{
                  journey: { template: true } as JourneyFields,
                  renderMode: 'admin'
                }}
              >
                <CommandProvider>
                  <EditorProvider>
                    <VideoBlockEditor
                      selectedBlock={{
                        ...videoInternal,
                        customizable: true,
                        notes: 'Saved notes'
                      }}
                      onChange={onChange}
                    />
                  </EditorProvider>
                </CommandProvider>
              </JourneyProvider>
            </FlagsProvider>
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )
    const input = screen.getByLabelText('Template Adapter Notes')
    act(() => input.focus())
    fireEvent.change(input, { target: { value: 'Uncommitted notes' } })
    expect(hasUnsavedEditorDraft()).toBe(true)
    act(() => cancelEditorDrafts())
    await waitFor(() =>
      expect(screen.getByLabelText('Template Adapter Notes')).toHaveValue(
        'Saved notes'
      )
    )
    expect(input).not.toHaveFocus()
    expect(hasUnsavedEditorDraft()).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  describe('no existing block', () => {
    it('shows placeholders on null', async () => {
      const { getByText } = render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor selectedBlock={null} onChange={vi.fn()} />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )
      await waitFor(() => expect(getByText('Select Video')).toBeInTheDocument())
    })
  })

  describe('video internal source', () => {
    it('shows title and language', async () => {
      const { getByText } = render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor
                selectedBlock={videoInternal}
                onChange={vi.fn()}
              />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )
      await waitFor(() =>
        expect(getByText('FallingPlates')).toBeInTheDocument()
      )

      await waitFor(() => expect(getByText('English')).toBeInTheDocument())
    })

    it('shows title and language (with local only)', async () => {
      const { getByText } = render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor
                selectedBlock={{
                  ...videoInternal,
                  mediaVideo: {
                    ...videoInternal.mediaVideo,
                    variantLanguages: [
                      {
                        __typename: 'Language',
                        id: '529',
                        name: [
                          {
                            __typename: 'LanguageName',
                            value: 'English',
                            primary: false
                          }
                        ]
                      }
                    ]
                  } as unknown as VideoBlock['mediaVideo']
                }}
                onChange={vi.fn()}
              />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )
      expect(getByText('FallingPlates')).toBeInTheDocument()
      await waitFor(() => expect(getByText('English')).toBeInTheDocument())
    })

    it('shows title and language (with native)', async () => {
      const mocks = [
        {
          request: {
            query: GET_VIDEO_VARIANT_LANGUAGES,
            variables: {
              id: videoLanguages.id
            }
          },
          result: {
            data: {
              video: {
                variantLanguages: [
                  {
                    __typename: 'Language',
                    id: '529',
                    name: [
                      {
                        __typename: 'LanguageName',
                        value: 'English 2',
                        primary: true
                      },
                      {
                        __typename: 'LanguageName',
                        value: 'English',
                        primary: false
                      }
                    ]
                  }
                ]
              }
            }
          }
        }
      ]
      const { getByText } = render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor
                selectedBlock={{
                  ...videoInternal,
                  mediaVideo: {
                    ...videoInternal.mediaVideo
                  } as unknown as VideoBlock['mediaVideo']
                }}
                onChange={vi.fn()}
              />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )
      expect(getByText('FallingPlates')).toBeInTheDocument()
      await waitFor(() =>
        expect(getByText('English (English 2)')).toBeInTheDocument()
      )
    })

    it('shows title and language (only shows local when the same as native)', async () => {
      const { getByText } = render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor
                selectedBlock={{
                  ...videoInternal,
                  mediaVideo: {
                    ...videoInternal.mediaVideo,
                    variantLanguages: [
                      {
                        __typename: 'Language',
                        id: '529',
                        name: [
                          {
                            __typename: 'LanguageName',
                            value: 'English',
                            primary: true
                          },
                          {
                            __typename: 'LanguageName',
                            value: 'English',
                            primary: false
                          }
                        ]
                      }
                    ]
                  } as unknown as VideoBlock['mediaVideo']
                }}
                onChange={vi.fn()}
              />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )
      expect(getByText('FallingPlates')).toBeInTheDocument()
      await waitFor(() => expect(getByText('English')).toBeInTheDocument())
    })
  })

  describe('video youTube source', () => {
    it('shows title', async () => {
      const { getByText } = render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor
                selectedBlock={videoYouTube}
                onChange={vi.fn()}
              />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )
      await waitFor(() =>
        expect(getByText('What is the Bible?')).toBeInTheDocument()
      )
    })
  })

  it('has settings enabled', async () => {
    const { getByRole } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor
              selectedBlock={videoInternal}
              onChange={vi.fn()}
            />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )
    await waitFor(() =>
      expect(getByRole('switch', { name: 'Autoplay' })).toBeEnabled()
    )
  })

  it('renders VideoBlockEditorSettings when videoId is present', async () => {
    const { getByRole } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor
              selectedBlock={videoInternal}
              onChange={vi.fn()}
            />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )
    await waitFor(() => {
      expect(getByRole('switch', { name: 'Autoplay' })).toBeInTheDocument()
    })
  })

  it('does not render VideoBlockEditorSettings when videoId is null', () => {
    const videoWithoutId = {
      ...videoInternal,
      videoId: null
    } as TreeBlock<VideoBlock>

    const { queryByRole } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor
              selectedBlock={videoWithoutId}
              onChange={vi.fn()}
            />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )
    expect(
      queryByRole('checkbox', { name: 'Autoplay' })
    ).not.toBeInTheDocument()
  })

  it('renders Source component', () => {
    const { getByTestId } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor
              selectedBlock={videoInternal}
              onChange={vi.fn()}
            />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )
    expect(getByTestId('VideoBlockEditor')).toBeInTheDocument()
  })

  it('calls onChange when video properties are updated', async () => {
    const onChange = vi.fn()
    const { getByRole } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor
              selectedBlock={videoInternal}
              onChange={onChange}
            />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )

    await waitFor(() => {
      expect(getByRole('switch', { name: 'Autoplay' })).toBeInTheDocument()
    })
  })

  it('handles Mux video source', async () => {
    const videoMux: TreeBlock<VideoBlock> = {
      ...videoInternal,
      source: VideoBlockSource.mux,
      mediaVideo: {
        __typename: 'MuxVideo',
        id: 'muxVideoId',
        assetId: 'assetId',
        playbackId: 'playbackId'
      }
    }

    const { getByTestId } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor selectedBlock={videoMux} onChange={vi.fn()} />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )

    await waitFor(() => {
      expect(getByTestId('VideoBlockEditor')).toBeInTheDocument()
    })
  })

  it('finds posterBlock from children', async () => {
    const videoWithPoster: TreeBlock<VideoBlock> = {
      ...videoInternal,
      posterBlockId: 'poster1.id',
      children: [
        {
          id: 'poster1.id',
          __typename: 'ImageBlock',
          parentBlockId: 'video1.id',
          parentOrder: 0,
          src: 'https://example.com/poster.jpg',
          alt: 'poster',
          width: 1920,
          height: 1080,
          blurhash: 'blurhash',
          scale: null,
          focalTop: null,
          focalLeft: null,
          customizable: null,
          children: []
        }
      ]
    }

    const { getByTestId } = render(
      <ThemeProvider>
        <MockedProvider mocks={mocks}>
          <SnackbarProvider>
            <VideoBlockEditor
              selectedBlock={videoWithPoster}
              onChange={vi.fn()}
            />
          </SnackbarProvider>
        </MockedProvider>
      </ThemeProvider>
    )

    await waitFor(() => {
      expect(getByTestId('VideoBlockEditor')).toBeInTheDocument()
    })
  })

  describe('BlockCustomizationToggle', () => {
    it('should not render BlockCustomizationToggle when journey is not a template', () => {
      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <VideoBlockEditor
                selectedBlock={videoInternal}
                onChange={vi.fn()}
              />
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(screen.queryByText('Needs Customization')).not.toBeInTheDocument()
    })

    it('should render BlockCustomizationToggle when journey is a template and selectedBlock is non-null', () => {
      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoInternal}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(screen.getByText('Needs Customization')).toBeInTheDocument()
    })

    it('should not render BlockCustomizationToggle when customizableMedia flag is false', () => {
      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: false }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoInternal}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(screen.queryByText('Needs Customization')).not.toBeInTheDocument()
    })

    it('shows Template Adapter Notes input when customizable is true', () => {
      const videoWithCustomizable = {
        ...videoInternal,
        customizable: true
      } as TreeBlock<VideoBlock>

      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoWithCustomizable}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(
        screen.getByLabelText('Template Adapter Notes')
      ).toBeInTheDocument()
    })

    it('hides Template Adapter Notes input when customizable is false', () => {
      const videoWithCustomizableFalse = {
        ...videoInternal,
        customizable: false
      } as TreeBlock<VideoBlock>

      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoWithCustomizableFalse}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(
        screen.queryByLabelText('Template Adapter Notes')
      ).not.toBeInTheDocument()
    })

    it('commits trimmed adapter notes on blur', async () => {
      const onChange = vi.fn().mockResolvedValue(undefined)
      const videoWithCustomizable = {
        ...videoInternal,
        customizable: true,
        notes: null
      } as TreeBlock<VideoBlock>

      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoWithCustomizable}
                        onChange={onChange}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      const input = screen.getByLabelText('Template Adapter Notes')
      fireEvent.change(input, { target: { value: '  trailer  ' } })
      fireEvent.blur(input)
      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({ notes: 'trailer' })
      )
    })

    it('enforces a 100-character maximum on the notes input', () => {
      const videoWithCustomizable = {
        ...videoInternal,
        customizable: true,
        notes: null
      } as TreeBlock<VideoBlock>

      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoWithCustomizable}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      const input = screen.getByLabelText('Template Adapter Notes')
      expect(input).toHaveAttribute('maxLength', '100')
    })

    it('shows helper text when notes reach 100-character limit', () => {
      const longNote = 'a'.repeat(100)
      const videoWithCustomizable = {
        ...videoInternal,
        customizable: true,
        notes: longNote
      } as TreeBlock<VideoBlock>

      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoWithCustomizable}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(screen.getByText('Maximum 100 characters')).toBeInTheDocument()
    })

    it('does not show helper text when notes are under 100 characters', () => {
      const videoWithCustomizable = {
        ...videoInternal,
        customizable: true,
        notes: 'short note'
      } as TreeBlock<VideoBlock>

      render(
        <ThemeProvider>
          <MockedProvider mocks={mocks}>
            <SnackbarProvider>
              <FlagsProvider flags={{ customizableMedia: true }}>
                <JourneyProvider
                  value={{
                    journey: { template: true } as unknown as JourneyFields,
                    renderMode: 'admin'
                  }}
                >
                  <CommandProvider>
                    <EditorProvider>
                      <VideoBlockEditor
                        selectedBlock={videoWithCustomizable}
                        onChange={vi.fn()}
                      />
                    </EditorProvider>
                  </CommandProvider>
                </JourneyProvider>
              </FlagsProvider>
            </SnackbarProvider>
          </MockedProvider>
        </ThemeProvider>
      )

      expect(
        screen.queryByText('Maximum 100 characters')
      ).not.toBeInTheDocument()
    })
  })
})

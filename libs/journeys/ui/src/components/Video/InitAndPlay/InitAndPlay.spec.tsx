import { act, cleanup, render, waitFor } from '@testing-library/react'
import { ComponentProps } from 'react'
import videojs from 'video.js'
import { type MockInstance } from 'vitest'

import { defaultVideoJsOptions } from '@core/shared/ui/defaultVideoJsOptions'

import { VideoBlockSource } from '../../../../__generated__/globalTypes'
import { TreeBlock, blockHistoryVar } from '../../../libs/block'
import { BlockFields_StepBlock as StepBlock } from '../../../libs/block/__generated__/BlockFields'
import { JourneyProvider } from '../../../libs/JourneyProvider'
import { JourneyFields as Journey } from '../../../libs/JourneyProvider/__generated__/JourneyFields'
import { extractYouTubeCaptionsAndAddTextTracks } from '../utils/extractYouTubeCaptionsAndAddTextTracks'
import { getCaptionsAndSubtitleTracks } from '../utils/getCaptionsAndSubtitleTracks'
import { getMuxMetadata } from '../utils/getMuxMetadata'
import { reapplyUnhandledSource } from '../utils/reapplyUnhandledSource'
import VideoJsPlayer from '../utils/videoJsTypes'

import { InitAndPlay } from '.'

vi.mock('../utils/getMuxMetadata', () => ({
  getMuxMetadata: vi.fn()
}))

vi.mock('../utils/getCaptionsAndSubtitleTracks', () => ({
  getCaptionsAndSubtitleTracks: vi.fn()
}))

vi.mock('../utils/extractYouTubeCaptionsAndAddTextTracks', () => ({
  extractYouTubeCaptionsAndAddTextTracks: vi.fn()
}))

vi.mock('../utils/reapplyUnhandledSource', () => ({
  reapplyUnhandledSource: vi.fn()
}))

const mockGetMuxMetadata = getMuxMetadata
const mockGetCaptionsAndSubtitleTracks = vi.mocked(getCaptionsAndSubtitleTracks)
const mockExtractYouTubeCaptionsAndAddTextTracks = vi.mocked(
  extractYouTubeCaptionsAndAddTextTracks
)
const mockReapplyUnhandledSource = vi.mocked(reapplyUnhandledSource)

describe('InitAndPlay', () => {
  let defaultProps: ComponentProps<typeof InitAndPlay>
  let player: VideoJsPlayer

  const defaultStepBlock = {
    __typename: 'StepBlock',
    id: 'step1.id',
    parentOrder: 0,
    children: []
  } as unknown as TreeBlock<StepBlock>

  beforeEach(() => {
    mockReapplyUnhandledSource.mockClear()
    const video = document.createElement('video')
    document.body.appendChild(video)
    player = videojs(video, {
      ...defaultVideoJsOptions,
      autoplay: true,
      muted: false,
      controls: true,
      controlBar: {
        playToggle: true,
        progressControl: {
          seekBar: true
        },
        fullscreenToggle: true
      }
    }) as VideoJsPlayer

    defaultProps = {
      videoRef: { current: video },
      player,
      setPlayer: vi.fn(),
      activeStep: true,
      selectedBlock: undefined,
      blockId: 'blockId',
      muted: false,
      startAt: 10,
      endAt: 100,
      autoplay: true,
      setLoading: vi.fn(),
      setShowPoster: vi.fn(),
      onDurationChange: vi.fn(),
      source: VideoBlockSource.internal,
      title: 'video title',
      mediaVideo: {
        __typename: 'MuxVideo',
        id: 'muxVideoId',
        assetId: 'muxAssetId',
        playbackId: 'muxPlaybackId'
      },
      videoVariantLanguageId: 'languageId',
      subtitleLanguage: null
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('should set player', () => {
    blockHistoryVar([defaultStepBlock])

    render(
      <JourneyProvider
        value={{ journey: { id: 'journeyId' } as unknown as Journey }}
      >
        <InitAndPlay {...defaultProps} />
      </JourneyProvider>
    )
    expect(defaultProps.setPlayer).toHaveBeenCalled()
    expect(mockGetMuxMetadata).toHaveBeenCalledWith({
      journeyId: 'journeyId',
      videoBlock: {
        id: 'blockId',
        title: 'video title',
        mediaVideo: {
          __typename: 'MuxVideo',
          id: 'muxVideoId',
          assetId: 'muxAssetId',
          playbackId: 'muxPlaybackId'
        },
        endAt: 100,
        videoVariantLanguageId: 'languageId'
      }
    })
  })

  it("leaves a journey video's source alone once ready", async () => {
    blockHistoryVar([defaultStepBlock])
    const ready = vi.fn()
    player.ready(ready)

    render(<InitAndPlay {...defaultProps} />)

    await waitFor(() => expect(ready).toHaveBeenCalled())
    expect(mockReapplyUnhandledSource).not.toHaveBeenCalled()
  })

  it('re-sets a server-rendered source once ready when asked to', async () => {
    blockHistoryVar([defaultStepBlock])

    render(<InitAndPlay {...defaultProps} reapplyServerSource />)

    await waitFor(() =>
      expect(mockReapplyUnhandledSource).toHaveBeenCalledWith(player)
    )
  })

  it('offers the given subtitle files as hidden text tracks', () => {
    blockHistoryVar([defaultStepBlock])
    const addRemoteTextTrack = vi.spyOn(player, 'addRemoteTextTrack')

    render(
      <InitAndPlay
        {...defaultProps}
        subtitleTracks={[
          {
            id: 'subtitleId',
            src: 'https://files.example.org/jesus-es.vtt',
            language: 'es',
            label: 'Spanish'
          }
        ]}
      />
    )

    expect(addRemoteTextTrack).toHaveBeenCalledWith(
      {
        id: 'subtitleId',
        kind: 'subtitles',
        src: 'https://files.example.org/jesus-es.vtt',
        srclang: 'es',
        label: 'Spanish',
        mode: 'hidden'
      },
      true
    )
  })

  it('should listen for player ready', () => {
    blockHistoryVar([defaultStepBlock])
    render(<InitAndPlay {...defaultProps} />)

    act(() => {
      player.trigger('ready')
    })

    expect(player?.currentTime()).toBe(defaultProps.startAt)
    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
  })

  it('should listen for player seeked', () => {
    blockHistoryVar([defaultStepBlock])
    render(<InitAndPlay {...defaultProps} />)

    act(() => {
      player?.trigger('seeked')
    })

    expect(player?.currentTime()).toBe(defaultProps.startAt)
    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
  })

  it('should listen for player canplay', () => {
    blockHistoryVar([defaultStepBlock])
    render(<InitAndPlay {...defaultProps} />)

    act(() => {
      player?.trigger('canplay')
    })

    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
  })

  it('should listen for player playing', () => {
    blockHistoryVar([defaultStepBlock])
    render(<InitAndPlay {...defaultProps} />)

    act(() => {
      player?.trigger('playing')
    })

    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
    expect(defaultProps.setShowPoster).toHaveBeenCalledWith(false)
  })

  it('should listen for player ended', () => {
    blockHistoryVar([defaultStepBlock])
    render(<InitAndPlay {...defaultProps} />)

    act(() => {
      player?.enterFullWindow()
      player?.trigger('ended')
    })

    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
    expect(player?.isFullscreen()).toBe(false)
  })

  it('should handle player duration change', () => {
    blockHistoryVar([defaultStepBlock])
    render(<InitAndPlay {...defaultProps} />)

    act(() => {
      player?.duration(20)
      player?.trigger('durationchange')
    })

    expect(defaultProps.onDurationChange).toHaveBeenCalledWith(20)
  })

  it('should handle autoplay', () => {
    blockHistoryVar([defaultStepBlock])
    const playStub = vi.spyOn(player, 'play')

    render(<InitAndPlay {...defaultProps} />)

    expect(playStub).toHaveBeenCalled()
  })

  it('allows autoplay after metadata while keeping an unfinished clip seek covered', () => {
    blockHistoryVar([defaultStepBlock])
    const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
    const video = defaultProps.videoRef.current!
    Object.defineProperty(video, 'readyState', { configurable: true, value: 1 })
    Object.defineProperty(video, 'seeking', { configurable: true, value: true })

    render(<InitAndPlay {...defaultProps} startAt={1} waitForInitialSeek />)

    expect(play).not.toHaveBeenCalled()
    act(() => player.trigger('loadedmetadata'))
    expect(player.currentTime()).toBe(0)
    expect(play).toHaveBeenCalled()
    expect(defaultProps.setLoading).not.toHaveBeenCalledWith(false)
    expect(defaultProps.setShowPoster).not.toHaveBeenCalledWith(false)

    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(video, 'seeking', {
      configurable: true,
      value: false
    })
    act(() => player.trigger('seeked'))
    expect(play).toHaveBeenCalled()
    expect(player.currentTime()).toBe(1)
    act(() => player.trigger('playing'))
    expect(defaultProps.setShowPoster).toHaveBeenCalledWith(false)
  })

  it('keeps the clip covered until a frame from the requested start is presented without blocking autoplay', () => {
    blockHistoryVar([defaultStepBlock])
    const video = defaultProps.videoRef.current!
    const onInitialFrameReady = vi.fn()
    const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
    let frameCallback: VideoFrameRequestCallback | undefined
    video.requestVideoFrameCallback = vi.fn((callback) => {
      frameCallback = callback
      return 1
    })
    video.cancelVideoFrameCallback = vi.fn()
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(video, 'seeking', {
      configurable: true,
      value: false
    })
    const { unmount } = render(
      <InitAndPlay
        {...defaultProps}
        startAt={1}
        waitForInitialSeek
        onInitialFrameReady={onInitialFrameReady}
      />
    )
    act(() => {
      player.currentTime(1)
      player.trigger('canplay')
      player.trigger('seeked')
    })
    expect(play).toHaveBeenCalled()
    expect(onInitialFrameReady).not.toHaveBeenCalled()

    act(() =>
      frameCallback?.(0, { mediaTime: 0.959 } as VideoFrameCallbackMetadata)
    )
    expect(onInitialFrameReady).not.toHaveBeenCalled()
    act(() =>
      frameCallback?.(0, { mediaTime: 1.001 } as VideoFrameCallbackMetadata)
    )
    expect(onInitialFrameReady).toHaveBeenCalledOnce()
    unmount()
    expect(video.cancelVideoFrameCallback).toHaveBeenCalled()
  })

  it('observes the playing media element when video.js has replaced the React video element', () => {
    blockHistoryVar([defaultStepBlock])
    const playingVideo = player
      .tech({ IWillNotUseThisInPlugins: true })
      .el() as HTMLVideoElement
    const replacedVideo = document.createElement('video')
    const onInitialFrameReady = vi.fn()
    let frameCallback: VideoFrameRequestCallback | undefined
    playingVideo.requestVideoFrameCallback = vi.fn((callback) => {
      frameCallback = callback
      return 1
    })
    playingVideo.cancelVideoFrameCallback = vi.fn()
    Object.defineProperty(playingVideo, 'seeking', {
      configurable: true,
      value: false
    })
    render(
      <InitAndPlay
        {...defaultProps}
        videoRef={{ current: replacedVideo }}
        autoplay={false}
        startAt={1}
        waitForInitialSeek
        onInitialFrameReady={onInitialFrameReady}
      />
    )
    expect(playingVideo.requestVideoFrameCallback).toHaveBeenCalled()
    act(() =>
      frameCallback?.(0, { mediaTime: 1.001 } as VideoFrameCallbackMetadata)
    )
    expect(onInitialFrameReady).toHaveBeenCalledOnce()
  })

  it('waits for a fresh frame when native loading discards the original frame callback', () => {
    blockHistoryVar([defaultStepBlock])
    const video = player
      .tech({ IWillNotUseThisInPlugins: true })
      .el() as HTMLVideoElement
    const onInitialFrameReady = vi.fn()
    let frameCallback: VideoFrameRequestCallback | undefined
    video.requestVideoFrameCallback = vi.fn((callback) => {
      frameCallback = callback
      return 1
    })
    video.cancelVideoFrameCallback = vi.fn()
    Object.defineProperty(video, 'seeking', {
      configurable: true,
      value: false
    })
    render(
      <InitAndPlay
        {...defaultProps}
        autoplay={false}
        startAt={1}
        waitForInitialSeek
        onInitialFrameReady={onInitialFrameReady}
      />
    )
    frameCallback = undefined
    act(() => player.trigger('loadeddata'))
    act(() =>
      frameCallback?.(0, { mediaTime: 1.001 } as VideoFrameCallbackMetadata)
    )
    expect(onInitialFrameReady).toHaveBeenCalledOnce()
  })

  it('hides a caption carried across the cut while paused at the start and restores it on play', () => {
    blockHistoryVar([defaultStepBlock])
    const track = player.addTextTrack('captions', 'English', 'en')!
    track.mode = 'hidden'
    track.addCue({
      startTime: 0,
      endTime: 1.08,
      text: '35',
      id: 'previous'
    } as VTTCue)
    track.addCue({
      startTime: 1.08,
      endTime: 2.08,
      text: '36',
      id: 'next'
    } as VTTCue)
    const previousCue = track.cues![0] as VTTCue
    const nextCue = track.cues![1] as VTTCue
    const video = defaultProps.videoRef.current!
    Object.defineProperty(video, 'paused', { configurable: true, value: true })
    player.currentTime(1)
    const { unmount } = render(
      <InitAndPlay
        {...defaultProps}
        autoplay={false}
        startAt={1}
        waitForInitialSeek
      />
    )
    expect(previousCue.text).toBe('')
    expect(nextCue.text).toBe('36')
    expect(track.mode).toBe('hidden')

    Object.defineProperty(video, 'paused', { configurable: true, value: false })
    act(() => player.trigger('play'))
    expect(previousCue.text).toBe('35')

    Object.defineProperty(video, 'paused', { configurable: true, value: true })
    act(() => player.trigger('pause'))
    expect(previousCue.text).toBe('')
    act(() => {
      player.currentTime(1.04)
      player.trigger('seeked')
    })
    expect(previousCue.text).toBe('35')
    act(() => {
      player.currentTime(1)
      player.trigger('seeked')
    })
    expect(previousCue.text).toBe('')
    unmount()
    expect(previousCue.text).toBe('35')
  })

  it('finishes the initial clip seek on a time update when seeked is not emitted', () => {
    blockHistoryVar([defaultStepBlock])
    const video = defaultProps.videoRef.current!
    Object.defineProperty(video, 'readyState', { configurable: true, value: 1 })
    Object.defineProperty(video, 'seeking', { configurable: true, value: true })
    render(<InitAndPlay {...defaultProps} startAt={1} waitForInitialSeek />)
    act(() => player.trigger('loadedmetadata'))
    expect(defaultProps.setLoading).not.toHaveBeenCalledWith(false)

    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(video, 'seeking', {
      configurable: true,
      value: false
    })
    act(() => player.trigger('timeupdate'))
    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
  })

  it('does not restart the initial clip seek when native media events still report an earlier time', () => {
    blockHistoryVar([defaultStepBlock])
    const video = defaultProps.videoRef.current!
    Object.defineProperty(video, 'readyState', { configurable: true, value: 1 })
    Object.defineProperty(video, 'seeking', {
      configurable: true,
      value: false
    })
    const currentTime = vi.spyOn(player, 'currentTime')
    render(
      <InitAndPlay
        {...defaultProps}
        startAt={1}
        autoplay={false}
        waitForInitialSeek
      />
    )
    act(() => player.trigger('loadedmetadata'))
    expect(currentTime.mock.calls.filter((args) => args[0] === 1)).toHaveLength(
      0
    )
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })
    act(() => player.trigger('canplay'))
    expect(currentTime.mock.calls.filter((args) => args[0] === 1)).toHaveLength(
      1
    )
    Object.defineProperty(video, 'seeking', { configurable: true, value: true })
    video.currentTime = 0
    act(() => {
      player.trigger('canplay')
      player.trigger('seeked')
      player.trigger('timeupdate')
    })
    expect(currentTime.mock.calls.filter((args) => args[0] === 1)).toHaveLength(
      1
    )
    expect(defaultProps.setLoading).toHaveBeenCalledWith(false)
  })

  it('preserves the excerpt position when a rendition reloads its metadata', () => {
    blockHistoryVar([defaultStepBlock])
    render(
      <InitAndPlay
        {...defaultProps}
        startAt={1}
        autoplay={false}
        waitForInitialSeek
      />
    )
    act(() => {
      player.currentTime(12)
      player.trigger('loadedmetadata')
    })
    expect(player.currentTime()).toBe(12)
  })

  it('should handle autoplay muted for first step', () => {
    const stepBlock = {
      __typename: 'StepBlock',
      id: 'step1.id',
      parentOrder: 0,
      children: [
        {
          __typename: 'CardBlock',
          id: 'card1.id',
          parentOrder: 0,
          children: [
            {
              __typename: 'VideoBlock',
              id: 'blockId',
              parentOrder: 0
            }
          ],
          showAssistant: null,
          expandChatByDefault: null
        }
      ]
    } as unknown as TreeBlock<StepBlock>
    blockHistoryVar([stepBlock])

    const playStub = vi.spyOn(player, 'play')

    render(<InitAndPlay {...defaultProps} />)

    expect(player.muted()).toBe(true)
    expect(playStub).toHaveBeenCalled()
  })

  it('should pause player when inactive', () => {
    blockHistoryVar([defaultStepBlock])

    render(<InitAndPlay {...defaultProps} />)
    expect(player.paused()).toBe(true)
  })

  it('should pause player when on admin', () => {
    const stepBlock = {
      __typename: 'StepBlock',
      id: 'step1.id',
      parentOrder: 0,
      children: []
    } as unknown as TreeBlock<StepBlock>

    const props = {
      ...defaultProps,
      selectedBlock: stepBlock
    }
    blockHistoryVar([stepBlock])

    render(<InitAndPlay {...props} />)
    expect(player.paused()).toBe(true)
  })

  describe('Mux subtitles', () => {
    let mockSubtitleTrack: TextTrack
    let mockCaptionTrack: TextTrack
    let readyStateSpy: MockInstance

    beforeEach(() => {
      mockSubtitleTrack = {
        kind: 'subtitles',
        mode: 'hidden',
        label: 'English',
        language: 'en',
        id: 'sub-en'
      } as TextTrack

      mockCaptionTrack = {
        kind: 'captions',
        mode: 'hidden',
        label: 'English CC',
        language: 'en',
        id: 'cap-en'
      } as TextTrack

      readyStateSpy = vi.spyOn(player, 'readyState').mockReturnValue(4)
    })

    afterEach(() => {
      readyStateSpy.mockRestore()
    })

    it('should show Mux subtitles when showGeneratedSubtitles is true', () => {
      mockGetCaptionsAndSubtitleTracks.mockReturnValue([
        mockSubtitleTrack,
        mockCaptionTrack
      ])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.mux,
        showGeneratedSubtitles: true
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockGetCaptionsAndSubtitleTracks).toHaveBeenCalledWith(player)
      expect(mockSubtitleTrack.mode).toBe('showing')
      expect(mockCaptionTrack.mode).toBe('showing')
    })

    it('should hide Mux subtitles when showGeneratedSubtitles is false', () => {
      const subtitleTrack = {
        ...mockSubtitleTrack,
        mode: 'showing' as TextTrackMode
      }
      mockGetCaptionsAndSubtitleTracks.mockReturnValue([
        subtitleTrack,
        mockCaptionTrack
      ])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.mux,
        showGeneratedSubtitles: false
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockGetCaptionsAndSubtitleTracks).toHaveBeenCalledWith(player)
      expect(subtitleTrack.mode).toBe('hidden')
    })

    it('should hide Mux subtitles when showGeneratedSubtitles is null', () => {
      const subtitleTrack = {
        ...mockSubtitleTrack,
        mode: 'showing' as TextTrackMode
      }
      mockGetCaptionsAndSubtitleTracks.mockReturnValue([
        subtitleTrack,
        mockCaptionTrack
      ])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.mux,
        showGeneratedSubtitles: null
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockGetCaptionsAndSubtitleTracks).toHaveBeenCalledWith(player)
      expect(subtitleTrack.mode).toBe('hidden')
    })

    it('should not affect subtitles when source is not mux', () => {
      const subtitleTrack = {
        ...mockSubtitleTrack,
        mode: 'hidden' as TextTrackMode
      }
      mockGetCaptionsAndSubtitleTracks.mockReturnValue([
        subtitleTrack,
        mockCaptionTrack
      ])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.youTube,
        showGeneratedSubtitles: true
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(subtitleTrack.mode).toBe('hidden')
    })

    it('should affect subtitle tracks and caption tracks', () => {
      const subtitleTrack = {
        ...mockSubtitleTrack,
        mode: 'hidden' as TextTrackMode
      }
      const captionTrack = {
        ...mockCaptionTrack,
        mode: 'hidden' as TextTrackMode
      }
      mockGetCaptionsAndSubtitleTracks.mockReturnValue([
        subtitleTrack,
        captionTrack
      ])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.mux,
        showGeneratedSubtitles: true
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(subtitleTrack.mode).toBe('showing')
      expect(captionTrack.mode).toBe('showing')
    })

    it('should not process subtitles when player readyState is not 4', () => {
      mockGetCaptionsAndSubtitleTracks.mockClear()
      readyStateSpy.mockReturnValue(0)

      mockGetCaptionsAndSubtitleTracks.mockReturnValue([
        mockSubtitleTrack,
        mockCaptionTrack
      ])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.mux,
        showGeneratedSubtitles: true
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockGetCaptionsAndSubtitleTracks).not.toHaveBeenCalled()
    })
  })

  describe('YouTube subtitles', () => {
    let readyStateSpy: MockInstance

    beforeEach(() => {
      readyStateSpy = vi.spyOn(player, 'readyState').mockReturnValue(4)
    })

    afterEach(() => {
      readyStateSpy.mockRestore()
    })

    it('should call extractYouTubeCaptionsAndAddTextTracks when source is YouTube', () => {
      const props = {
        ...defaultProps,
        source: VideoBlockSource.youTube,
        subtitleLanguage: null
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).toHaveBeenCalledWith({
        player,
        subtitleLanguage: null
      })
    })

    it('should call extractYouTubeCaptionsAndAddTextTracks with subtitleLanguage', () => {
      const subtitleLanguage = {
        __typename: 'Language' as const,
        id: 'en-id',
        bcp47: 'en'
      }

      const props = {
        ...defaultProps,
        source: VideoBlockSource.youTube,
        subtitleLanguage
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).toHaveBeenCalledWith({
        player,
        subtitleLanguage
      })
    })

    it('should not call extractYouTubeCaptionsAndAddTextTracks when source is not YouTube', () => {
      mockExtractYouTubeCaptionsAndAddTextTracks.mockClear()
      mockGetCaptionsAndSubtitleTracks.mockReturnValue([])

      const props = {
        ...defaultProps,
        source: VideoBlockSource.mux,
        subtitleLanguage: null
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).not.toHaveBeenCalled()
    })

    it('should not call extractYouTubeCaptionsAndAddTextTracks when player readyState is not 4', () => {
      mockExtractYouTubeCaptionsAndAddTextTracks.mockClear()
      readyStateSpy.mockReturnValue(0)

      const props = {
        ...defaultProps,
        source: VideoBlockSource.youTube,
        subtitleLanguage: null
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).not.toHaveBeenCalled()
    })

    it('should call extractYouTubeCaptionsAndAddTextTracks when readyState changes to 4', () => {
      readyStateSpy.mockReturnValue(0)

      const props = {
        ...defaultProps,
        source: VideoBlockSource.youTube,
        subtitleLanguage: null
      }

      blockHistoryVar([defaultStepBlock])
      render(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).not.toHaveBeenCalled()

      readyStateSpy.mockReturnValue(4)

      const { rerender } = render(<InitAndPlay {...props} />)
      rerender(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).toHaveBeenCalledWith({
        player,
        subtitleLanguage: null
      })
    })

    it('should call extractYouTubeCaptionsAndAddTextTracks when subtitleLanguage changes', () => {
      const props = {
        ...defaultProps,
        source: VideoBlockSource.youTube,
        subtitleLanguage: null
      }

      blockHistoryVar([defaultStepBlock])
      const { rerender } = render(<InitAndPlay {...props} />)

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).toHaveBeenCalledWith({
        player,
        subtitleLanguage: null
      })

      const newSubtitleLanguage = {
        __typename: 'Language' as const,
        id: 'en-id',
        bcp47: 'en'
      }

      mockExtractYouTubeCaptionsAndAddTextTracks.mockClear()
      rerender(
        <InitAndPlay {...props} subtitleLanguage={newSubtitleLanguage} />
      )

      expect(mockExtractYouTubeCaptionsAndAddTextTracks).toHaveBeenCalledWith({
        player,
        subtitleLanguage: newSubtitleLanguage
      })
    })
  })
})

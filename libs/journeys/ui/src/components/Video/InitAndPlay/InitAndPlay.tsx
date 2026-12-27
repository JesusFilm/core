import {
  Dispatch,
  ReactElement,
  RefObject,
  SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import videojs from 'video.js'

import { defaultVideoJsOptions } from '@core/shared/ui/defaultVideoJsOptions'

import { VideoBlockSource } from '../../../../__generated__/globalTypes'
import { TreeBlock, useBlocks } from '../../../libs/block'
import { useJourney } from '../../../libs/JourneyProvider'
import {
  VideoFields_mediaVideo,
  VideoFields_subtitleLanguage
} from '../__generated__/VideoFields'
import { extractYouTubeCaptionsAndAddTextTracks } from '../utils/extractYouTubeCaptionsAndAddTextTracks'
import { getCaptionsAndSubtitleTracks } from '../utils/getCaptionsAndSubtitleTracks'
import { getMuxMetadata } from '../utils/getMuxMetadata'
import { reapplyUnhandledSource } from '../utils/reapplyUnhandledSource'
import { removeAllRemoteTextTracks } from '../utils/removeAllRemoteTextTracks'
import VideoJsPlayer from '../utils/videoJsTypes'

import { useClipStartCaptions } from './useClipStartCaptions'

import 'videojs-mux'

/** A subtitle file to offer in the player's subtitle menu. */
export interface SubtitleTrack {
  id: string
  /** The VTT file. */
  src: string
  /** BCP 47 tag, what the track reports as its language. */
  language: string
  label: string
}

interface InitAndPlayProps {
  videoRef: RefObject<HTMLVideoElement | null>
  player?: VideoJsPlayer
  setPlayer: Dispatch<SetStateAction<VideoJsPlayer | undefined>>
  selectedBlock?: TreeBlock
  blockId: string
  muted: boolean | null
  startAt: number | null
  endAt: number | null
  autoplay: boolean | null
  source: VideoBlockSource
  setLoading: Dispatch<SetStateAction<boolean>>
  setShowPoster: Dispatch<SetStateAction<boolean>>
  onDurationChange: (duration: number) => void
  activeStep?: boolean
  title: string | null
  mediaVideo: VideoFields_mediaVideo | null
  videoVariantLanguageId: string | null
  subtitleLanguage: VideoFields_subtitleLanguage | null
  showGeneratedSubtitles?: boolean | null
  /** Subtitle files added as hidden text tracks beside the stream's own. */
  subtitleTracks?: SubtitleTrack[]
  /** Run source handlers if the media element started loading before video.js attached. */
  reapplyServerSource?: boolean
  /** Skip leading Mux segment padding after media data loads. */
  waitForInitialSeek?: boolean
  /** Reveal clipped media only after a frame at or beyond its start is presented. */
  onInitialFrameReady?: () => void
  sourceUrl?: string
}

export function InitAndPlay({
  videoRef,
  player,
  setPlayer,
  selectedBlock,
  blockId,
  muted,
  startAt,
  endAt,
  autoplay,
  source,
  setLoading,
  setShowPoster,
  onDurationChange,
  activeStep = false,
  title,
  mediaVideo,
  videoVariantLanguageId,
  subtitleLanguage,
  showGeneratedSubtitles,
  subtitleTracks,
  reapplyServerSource = false,
  waitForInitialSeek = false,
  onInitialFrameReady,
  sourceUrl
}: InitAndPlayProps): ReactElement {
  const { journey, renderMode } = useJourney()
  const { blockHistory } = useBlocks()
  const activeBlock = blockHistory[blockHistory.length - 1]
  const [error, setError] = useState(false)
  const playerInitializedRef = useRef(false)
  const seekKey = `${sourceUrl}:${startAt}`
  const [preparedSource, setPreparedSource] = useState<string>()
  const readyToPlay = !waitForInitialSeek || preparedSource === seekKey
  useClipStartCaptions(player, startAt ?? 0, waitForInitialSeek)

  const muxMetadata = useMemo(() => {
    return journey != null
      ? getMuxMetadata({
          journeyId: journey.id,
          videoBlock: {
            id: blockId,
            title,
            mediaVideo,
            endAt,
            videoVariantLanguageId
          }
        })
      : {}
  }, [journey, blockId, title, mediaVideo, endAt, videoVariantLanguageId])

  // Initiate video player
  useEffect(() => {
    if (videoRef.current != null && !playerInitializedRef.current) {
      const created = videojs(videoRef.current, {
        ...defaultVideoJsOptions,
        controls: false,
        controlBar: false,
        bigPlayButton: false,
        loadingSpinner: false,
        // Make video fill container instead of set aspect ratio
        fill: true,
        userActions: {
          hotkeys: true,
          doubleClick: true
        },
        responsive: true,
        muted: muted === true,
        autoplay: autoplay === true && source === VideoBlockSource.youTube,
        plugins: {
          mux: {
            debug: false,
            data: muxMetadata
          }
        }
      }) as VideoJsPlayer
      // A server-rendered <video> is already on its <source> natively, which
      // makes video.js skip its source handlers; feed them once ready.
      if (reapplyServerSource)
        created.ready(() => reapplyUnhandledSource(created))
      setPlayer(created)
      playerInitializedRef.current = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- should only run once unless videoRef.current is null
  }, [videoRef.current])

  useEffect(() => {
    // video.js's currentSource() declaration incorrectly returns Tech instead of its source object.
    const currentSource = player?.currentSource() as
      | { src?: string }
      | undefined
    if (player == null || sourceUrl == null || currentSource?.src === sourceUrl)
      return
    setLoading(true)
    setShowPoster(true)
    player.src({ src: sourceUrl, type: 'application/x-mpegURL' })
  }, [player, sourceUrl, setLoading, setShowPoster])

  useEffect(() => {
    if (player == null || onInitialFrameReady == null) return
    const startTime = startAt ?? 0
    let video: HTMLVideoElement | undefined
    let frameRequest: number | undefined
    let paintRequest: number | undefined
    let complete = false

    const reveal = (): void => {
      if (complete) return
      complete = true
      onInitialFrameReady()
    }
    const checkAfterPaint = (): void => {
      if (complete) return
      const media = player.tech({ IWillNotUseThisInPlugins: true })?.el()
      if (
        !(media instanceof HTMLVideoElement) ||
        typeof media.requestVideoFrameCallback === 'function'
      )
        return
      if (paintRequest != null) cancelAnimationFrame(paintRequest)
      paintRequest = requestAnimationFrame(() => {
        if (
          !media.seeking &&
          media.readyState >= 2 &&
          media.currentTime >= startTime
        )
          reveal()
      })
    }
    // video.js can replace the React media element when selecting its tech.
    // Native source loads and seeks can also discard a pending frame callback.
    const observeFrame = (): void => {
      if (complete) return
      const media = player.tech({ IWillNotUseThisInPlugins: true })?.el()
      if (!(media instanceof HTMLVideoElement)) return
      if (frameRequest != null) video?.cancelVideoFrameCallback(frameRequest)
      video = media
      if (typeof media.requestVideoFrameCallback !== 'function') {
        checkAfterPaint()
        return
      }
      const checkFrame: VideoFrameRequestCallback = (_now, metadata) => {
        if (complete) return
        if (!media.seeking && metadata.mediaTime >= startTime) {
          reveal()
          return
        }
        frameRequest = media.requestVideoFrameCallback(checkFrame)
      }
      frameRequest = media.requestVideoFrameCallback(checkFrame)
    }
    const frameEvents = ['loadeddata', 'seeked', 'playing']
    player.on(frameEvents, observeFrame)
    player.on(['canplay', 'timeupdate'], checkAfterPaint)
    observeFrame()
    return () => {
      complete = true
      if (frameRequest != null) video?.cancelVideoFrameCallback(frameRequest)
      if (paintRequest != null) cancelAnimationFrame(paintRequest)
      player.off(frameEvents, observeFrame)
      player.off(['canplay', 'timeupdate'], checkAfterPaint)
    }
  }, [player, startAt, sourceUrl, onInitialFrameReady])

  // Initiate video player listeners
  useEffect(() => {
    const startTime = startAt ?? 0
    let initialSeekRequested = false

    const handleStopLoading = (): void => {
      if (waitForInitialSeek) {
        if (player == null || player.readyState() < 1) return
        // Native iOS HLS can leave a metadata-only seek pending indefinitely.
        // Allow Play to load media data before requesting the initial seek.
        if (!initialSeekRequested && player.readyState() >= 2) {
          initialSeekRequested = true
          if ((player.currentTime() ?? 0) < startTime)
            player.currentTime(startTime)
        }
        setPreparedSource(seekKey)
        if (autoplay !== true && player.paused()) {
          setLoading(false)
          return
        }
        if (player.seeking() || player.readyState() < 2) return
      } else if (player != null && (player.currentTime() ?? 0) < startTime) {
        player.currentTime(startTime)
      }
      setLoading(false)
    }
    const handleVideoReady = (): void => {
      if (player != null) {
        if (!waitForInitialSeek) player.currentTime(startTime)
        // iOS blocks videos from calling seeked so loading hangs
        void handleStopLoading()
      }
    }
    const handlePlaying = (): void => {
      handleStopLoading()
      if (
        waitForInitialSeek &&
        (player?.seeking() || (player?.currentTime() ?? 0) < startTime)
      )
        return
      setShowPoster(false)
    }
    // Some iOS playback paths do not emit seeked until playback is initiated.
    const handleInitialTimeUpdate = (): void => {
      if (player?.paused()) handleStopLoading()
      else handlePlaying()
    }
    const handleVideoEnd = (): void => {
      setLoading(false)
      if (
        player?.isFullscreen() === true &&
        player != null &&
        renderMode !== 'embed'
      ) {
        void player.exitFullscreen()
      }
    }

    if (player != null) {
      if (selectedBlock === undefined) {
        player.on('ready', handleVideoReady)
        player.on('loadedmetadata', handleStopLoading)
        // Video jumps to new time and finishes loading - occurs on autoplay
        player.on('seeked', handleStopLoading)
        player.on('canplay', handleStopLoading)
        player.on('playing', handlePlaying)
        player.on('ended', handleVideoEnd)
        if (waitForInitialSeek) player.on('timeupdate', handleInitialTimeUpdate)
      }
    }

    return () => {
      if (player != null) {
        player.off('ready', handleVideoReady)
        player.off('loadedmetadata', handleStopLoading)
        player.off('seeked', handleStopLoading)
        player.off('canplay', handleStopLoading)
        player.off('playing', handlePlaying)
        player.off('ended', handleVideoEnd)
        player.off('timeupdate', handleInitialTimeUpdate)
      }
    }
  }, [
    player,
    selectedBlock,
    startAt,
    autoplay,
    activeBlock,
    blockId,
    activeStep,
    renderMode,
    setLoading,
    setShowPoster,
    waitForInitialSeek,
    seekKey
  ])

  // player.duration() can change after play
  useEffect(() => {
    if (player != null) {
      const handleDurationChange = (): void => {
        if (player != null) {
          const playerDuration =
            (player.duration() ?? 0) > 0 ? player.duration() : null

          if (playerDuration != null) {
            onDurationChange(playerDuration)
          }
        }
      }

      if (selectedBlock === undefined) {
        player.on('durationchange', handleDurationChange)
      }
      return () => {
        if (player != null) {
          player.off('durationchange', handleDurationChange)
        }
      }
    }
  }, [endAt, player, selectedBlock, onDurationChange])

  // Play the video when active
  useEffect(() => {
    if (player == null || autoplay !== true || !readyToPlay) return

    if (activeStep) {
      const block = activeBlock.children[0]?.children[0] ?? undefined
      const onFirstStep =
        block?.__typename === 'VideoBlock' && activeBlock?.parentOrder === 0
      if (onFirstStep) {
        player.muted(true)
      }

      // Tries to autoplay, fallback to muted autoplay if not allowed
      const playPromise = player.play()
      if (playPromise != null) {
        playPromise.catch(() => {
          player.muted(true)
          setError(true)
        })
      }

      if (error) {
        void playPromise
      }
    }
  }, [
    activeStep,
    activeBlock,
    autoplay,
    blockId,
    player,
    setError,
    error,
    readyToPlay
  ])

  // Pause video when inactive or admin
  useEffect(() => {
    if (player == null) return
    if (!activeStep || selectedBlock !== undefined) {
      player.pause()
    }
  }, [activeStep, player, selectedBlock])

  // Offer the given subtitle files as text tracks, hidden until chosen.
  useEffect(() => {
    if (player == null || subtitleTracks == null || subtitleTracks.length === 0)
      return
    removeAllRemoteTextTracks(player)
    subtitleTracks.forEach((track) => {
      player.addRemoteTextTrack(
        {
          id: track.id,
          kind: 'subtitles',
          src: track.src,
          srclang: track.language,
          label: track.label,
          mode: 'hidden'
        },
        true
      )
    })
  }, [player, subtitleTracks])

  // Set subtitles and closed captions when loaded
  useEffect(() => {
    if (player == null || player?.readyState() !== 4) return

    if (source === VideoBlockSource.youTube) {
      extractYouTubeCaptionsAndAddTextTracks({
        player,
        subtitleLanguage
      })
    }
    if (source === VideoBlockSource.mux) {
      const tracks = getCaptionsAndSubtitleTracks(player)
      tracks.forEach((track) => {
        if (
          track.kind === 'subtitles' ||
          track.kind === 'captions'
          // add this check in once subtitleLanguage gets mutated
          //  &&
          // track.language === subtitleLanguage?.bcp47
        ) {
          track.mode = showGeneratedSubtitles ? 'showing' : 'hidden'
        }
      })
    }
    // player ready state is needed in deps array to ensure useEffect is fired at correct time
  }, [
    player,
    source,
    subtitleLanguage,
    player?.readyState(),
    showGeneratedSubtitles
  ])

  return <></>
}

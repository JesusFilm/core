import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Fade from '@mui/material/Fade'
import Stack from '@mui/material/Stack'
import { styled, useTheme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import fscreen from 'fscreen'
import {
  MouseEventHandler,
  ReactElement,
  useEffect,
  useReducer,
  useRef,
  useState
} from 'react'

import { isIOS, isIPhone } from '@core/shared/ui/deviceUtils'
import { secondsToTimeFormat } from '@core/shared/ui/timeFormat'

import { VideoBlockSource } from '../../../../__generated__/globalTypes'
import { useBlocks } from '../../../libs/block'
import { useJourney } from '../../../libs/JourneyProvider'
import {
  PlaybackEvent,
  type PlaybackState,
  playbackReducer
} from '../utils/playbackReducer'
import VideoJsPlayer from '../utils/videoJsTypes'
import { VideoStats } from '../VideoStats'

import { DesktopControls } from './DesktopControls'
import { MobileControls } from './MobileControls'
import { PlaybackIcon } from './PlaybackIcon'
import { useCaptionOffset } from './useCaptionOffset'

interface VideoControlProps {
  player: VideoJsPlayer
  startAt: number
  endAt: number
  isYoutube?: boolean
  source: VideoBlockSource
  loading?: boolean
  autoplay?: boolean
  muted?: boolean
  activeStep?: boolean
  disabled?: boolean
}

const StyledVideoGradient = styled(Box)`
  width: 100%;
  height: 25%;
  position: absolute;
  bottom: 0;
  z-index: 1;
  /* @noflip */
  background: linear-gradient(
    to top,
    #000000a6 0%,
    #00000080 15%,
    #00000000 95%
  );
`

export function VideoControls({
  player,
  startAt,
  endAt,
  isYoutube = false,
  source,
  loading = false,
  muted: initialMuted = false,
  activeStep = false,
  disabled = false
}: VideoControlProps): ReactElement {
  const { renderMode } = useJourney()
  const [active, setActive] = useState(true)
  const [displayTime, setDisplayTime] = useState('0:00')
  const [progress, setProgress] = useState(0)
  const [volume, setVolume] = useState((player.volume() ?? 1) * 100)
  const [showStats, setShowStats] = useState(false)
  const [state, dispatch] = useReducer(playbackReducer, {
    // Explicit muted state since player.muted state lags when video paused
    muted: initialMuted,
    playing: false,
    action: 'play'
  } as PlaybackState)

  // Explicit fullscreen state since player.fullscreen state lags when video paused
  const [fullscreen, setFullscreen] = useState(
    fscreen.fullscreenElement != null || (player.isFullscreen() ?? false)
  )

  const theme = useTheme()
  const isMobile = useMediaQuery(
    `(max-width:${theme.breakpoints.values.lg - 0.5}px)`
  )

  const {
    showHeaderFooter,
    setShowHeaderFooter,
    showNavigation,
    setShowNavigation
  } = useBlocks()

  // EndAt could be 0 if player not yet initialised
  const durationSeconds = endAt - startAt
  const duration =
    durationSeconds < 0
      ? null
      : secondsToTimeFormat(durationSeconds, { trimZeroes: true })

  const visible = !state.playing || active || loading

  // Hide navigation when invisible, show navigation when paused or active
  useEffect(() => {
    if (showNavigation && !visible) {
      setShowNavigation(false)
    }
  }, [showNavigation, setShowNavigation, visible])

  // Handle play event
  useEffect(() => {
    const handleVideoPlay = (): void => {
      const currentTime = player.currentTime() ?? 0
      if (
        (currentTime < startAt &&
          (source !== VideoBlockSource.mux ||
            (!player.seeking() && player.readyState() >= 2))) ||
        currentTime >= endAt
      )
        player.currentTime(startAt)
      // Always mute first video
      if (player.muted() ?? false) {
        dispatch({ type: PlaybackEvent.MUTE })
      }
      dispatch({ type: PlaybackEvent.PLAY })
      if (startAt > 0 && (player.currentTime() ?? 0) < startAt) {
        setProgress(0)
      }
      if (isYoutube) {
        if (player.hasStarted_) {
          setShowHeaderFooter(!fullscreen)
        } else {
          setShowHeaderFooter(false)
          setTimeout(() => setShowHeaderFooter(!fullscreen), 3500)
        }
      }
    }
    player.on('play', handleVideoPlay)
    return () => {
      player.off('play', handleVideoPlay)
    }
  }, [
    player,
    isYoutube,
    fullscreen,
    startAt,
    endAt,
    setShowHeaderFooter,
    source
  ])

  // Handle pause event
  useEffect(() => {
    const handleVideoPause = (): void => {
      dispatch({ type: PlaybackEvent.PAUSE })
      const videoHasClashingUI = isYoutube
      if (videoHasClashingUI && activeStep) {
        setShowHeaderFooter(false)
      }
    }
    player.on('pause', handleVideoPause)
    return () => {
      player.off('pause', handleVideoPause)
    }
  }, [player, isYoutube, setShowHeaderFooter, activeStep])

  // Handle time update event
  useEffect(() => {
    // Recalculate for startAt/endAt snippet
    const handleVideoTimeChange = (): void => {
      if (endAt > 0 && (player.currentTime() ?? 0) >= endAt) {
        // 1) Trigger pause, we get an error if trying to update time here
        player.pause()
      }
      if ((player.currentTime() ?? 0) >= startAt) {
        setDisplayTime(
          secondsToTimeFormat(
            Math.min(player.currentTime() ?? 0, endAt) - startAt,
            {
              trimZeroes: true
            }
          )
        )
      }
      setProgress(
        Math.max(
          0,
          Math.min((player.currentTime() ?? 0) - startAt, endAt - startAt)
        )
      )
    }
    player.on('timeupdate', handleVideoTimeChange)
    return () => {
      player.off('timeupdate', handleVideoTimeChange)
    }
  }, [player, startAt, endAt])

  // Native controls and keyboard shortcuts also seek, bypassing our progress bar.
  useEffect(() => {
    // Native iOS can report the old position again while a correction is pending.
    let pendingCorrection: number | undefined
    const handleSeeking = (): void => {
      const currentTime = player.currentTime() ?? 0
      const target = Math.max(startAt, Math.min(currentTime, endAt))
      if (
        target !== currentTime &&
        (source !== VideoBlockSource.mux || pendingCorrection !== target)
      ) {
        pendingCorrection = target
        player.currentTime(target)
      }
      if (currentTime >= endAt) player.pause()
    }
    const handlePositionUpdate = (): void => {
      const currentTime = player.currentTime() ?? 0
      if (!player.seeking() && currentTime >= startAt && currentTime <= endAt)
        pendingCorrection = undefined
    }
    player.on('seeking', handleSeeking)
    player.on('timeupdate', handlePositionUpdate)
    return () => {
      player.off('seeking', handleSeeking)
      player.off('timeupdate', handlePositionUpdate)
    }
  }, [player, startAt, endAt, source])

  // Handle user active event
  useEffect(() => {
    // Triggers when video is playing / controls faded and screen is clicked
    const handleUserActive = (): void => {
      setShowNavigation(true)
      setActive(true)
    }
    const handleUserInactive = (): void => setActive(false)

    player.on('useractive', handleUserActive)
    player.on('userinactive', handleUserInactive)
    return () => {
      player.off('useractive', handleUserActive)
      player.off('userinactive', handleUserInactive)
    }
  }, [player, setShowNavigation])

  // Handle volume change event
  useEffect(() => {
    const handleVideoVolumeChange = (): void =>
      setVolume((player.volume() ?? 1) * 100)

    player.on('volumechange', handleVideoVolumeChange)
    return () => {
      player.off('volumechange', handleVideoVolumeChange)
    }
  }, [player])

  // Handle fullscreen change event
  useEffect(() => {
    const handleFullscreenChange = (): void => {
      const fullscreen =
        fscreen.fullscreenElement != null || (player.isFullscreen() ?? false)
      setFullscreen(fullscreen)

      const videoHasClashingUI =
        isYoutube && !state.playing && (player.userActive() ?? true)
      if (videoHasClashingUI) {
        setShowHeaderFooter(false)
      } else {
        setShowHeaderFooter(!fullscreen)
      }

      if (!fullscreen && renderMode === 'embed' && !isIPhone() && activeStep) {
        player.pause()
      }

      if (fullscreen && renderMode === 'embed' && !isIPhone() && activeStep) {
        void player.play()
      }
    }

    if (fscreen.fullscreenEnabled) {
      fscreen.addEventListener('fullscreenchange', handleFullscreenChange)
    } else {
      player.on('fullscreenchange', handleFullscreenChange)
    }
    return () => {
      if (fscreen.fullscreenEnabled) {
        fscreen.removeEventListener('fullscreenchange', handleFullscreenChange)
      } else {
        player.off('fullscreenchange', handleFullscreenChange)
      }
    }
  }, [
    player,
    isYoutube,
    state,
    setShowHeaderFooter,
    setShowNavigation,
    renderMode,
    activeStep
  ])

  function handlePlay(): void {
    if (disabled) return
    if (!state.playing) {
      const time = player.currentTime() ?? 0
      if (
        (time < startAt &&
          (source !== VideoBlockSource.mux ||
            (!player.seeking() && player.readyState() >= 2))) ||
        time >= endAt
      ) {
        player.currentTime(startAt)
        setProgress(0)
        setDisplayTime('0:00')
      }
      void player.play()
      // Youtube breaks when this is gone
      dispatch({ type: PlaybackEvent.PLAY })
    } else {
      void player.pause()
      setShowNavigation(true)
      dispatch({ type: PlaybackEvent.PAUSE })
    }
  }

  const handlePlaybackEvent = (): void => {
    // Ensures desktop only uses play/pause events
    if (!isMobile) {
      handlePlay()
    } else {
      const mobileActions = {
        play: handlePlay,
        pause: handlePlay,
        unmute: handleMute
      }

      mobileActions[state.action]()
    }
  }

  function handleFullscreen(): void {
    if (renderMode === 'embed' && !isIPhone()) return
    if (fullscreen) {
      if (fscreen.fullscreenEnabled) {
        void fscreen.exitFullscreen()
      } else {
        void player.exitFullscreen()
      }
    } else {
      if (fscreen.fullscreenEnabled) {
        const activeCard = document.querySelectorAll(
          '.active-card .MuiBox-root'
        )[0]
        if (activeCard != null) {
          void fscreen.requestFullscreen(activeCard)
        }
      } else {
        void player.requestFullscreen()
      }
    }
  }

  function handleSeek(e: Event, value: number | number[]): void {
    if (disabled) return
    if (!Array.isArray(value)) {
      const progress = Math.max(0, Math.min(value, durationSeconds))
      setProgress(progress)
      setDisplayTime(secondsToTimeFormat(progress, { trimZeroes: true }))
      player.currentTime(startAt + progress)
    }
  }

  function handleMute(): void {
    state.muted
      ? dispatch({ type: PlaybackEvent.UNMUTE })
      : dispatch({ type: PlaybackEvent.MUTE })

    player.muted(!state.muted)
  }

  function handleVolume(e: Event, value: number | number[]): void {
    if (!Array.isArray(value)) {
      // Should mute when volume is zero to prevent extra click on unmute button when volume is dragged to zero
      if (value > 0) {
        player.muted(false)
        setVolume(value)
        dispatch({ type: PlaybackEvent.UNMUTE })
        player.volume(value / 100)
      } else {
        player.muted(true)
        dispatch({ type: PlaybackEvent.MUTE })
        setVolume(0)
        player.volume(0)
      }
    }
  }

  function handleToggleStats(event: React.MouseEvent): void {
    event.stopPropagation()
    setShowStats((prev) => !prev)
    player.userActive(true)
  }

  // Held in a ref so a pending single-click timeout survives re-renders and,
  // crucially, can be cleared on unmount — otherwise the deferred play/pause
  // fires against a torn-down player.
  const clickTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined)
  const mobileButtonRowRef = useRef<HTMLDivElement>(null)
  useCaptionOffset(player, mobileButtonRowRef)

  useEffect(() => {
    return () => {
      if (clickTimeoutRef.current != null) clearTimeout(clickTimeoutRef.current)
    }
  }, [])

  function getClickHandler(
    onClick: MouseEventHandler,
    onDblClick: MouseEventHandler,
    delay = 250
  ): MouseEventHandler {
    return (event) => {
      event.stopPropagation()
      if (clickTimeoutRef.current == null) {
        clickTimeoutRef.current = setTimeout(() => {
          onClick(event)
          clickTimeoutRef.current = undefined
        }, delay)
      } else {
        clearTimeout(clickTimeoutRef.current)
        clickTimeoutRef.current = undefined
        onDblClick(event)
      }
    }
  }

  return (
    <>
      <Fade
        in={visible}
        style={{
          transitionDelay: visible ? undefined : '2s',
          transitionDuration: '225ms'
        }}
        timeout={{ exit: 1000 }}
      >
        <StyledVideoGradient />
      </Fade>
      <Box
        aria-label="video-controls"
        role="region"
        dir="ltr"
        sx={{
          position: 'absolute',
          zIndex: 1000,
          top: 0,
          right: 0,
          bottom: { xs: 0, lg: 4 },
          left: 0,
          cursor: visible ? undefined : 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none'
        }}
        onClick={getClickHandler(handlePlaybackEvent, handleFullscreen)}
        onMouseMove={() => player.userActive(true)}
        onTouchEnd={(e) => {
          const target = e.target as Element
          const controlsHidden = !(player.userActive() ?? true)
          const videoControlsNotClicked =
            !target.classList.contains('MuiSlider-root') &&
            !target.classList.contains('MuiSlider-rail') &&
            !target.classList.contains('MuiSlider-track') &&
            !target.classList.contains('MuiSvgIcon-root') &&
            target.nodeName !== 'path'
          // iOS: pause video on first click, default just shows controls.
          if (controlsHidden && videoControlsNotClicked && isIOS()) {
            void player.pause()
            dispatch({ type: PlaybackEvent.PAUSE })
          }
          player.userActive(true)
        }}
        data-testid="JourneysVideoControls"
      >
        <Stack
          sx={{
            justifyContent: 'center',
            flexGrow: 1,
            alignItems: 'center',
            height: '100%'
          }}
        >
          <PlaybackIcon state={state} loading={loading} visible={visible} />

          {/* Add VideoStats component outside of the Fade component so it stays visible */}
          {showStats && (
            <VideoStats player={player} startAt={startAt} endAt={endAt} />
          )}

          <Fade
            in={visible}
            style={{
              transitionDelay: visible ? undefined : '2s',
              transitionDuration: '225ms'
            }}
            timeout={{ exit: 1000 }}
          >
            <Container
              data-testid="vjs-jfp-custom-controls"
              maxWidth="xxl"
              sx={{
                zIndex: 1,
                transitionDelay: visible ? undefined : '0.5s',
                pb: {
                  xs: showHeaderFooter || isYoutube ? 28 : 2,
                  sm: showHeaderFooter || isYoutube ? 15 : 2,
                  lg: 2
                },
                position: 'absolute',
                bottom: 0
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <MobileControls
                showTime={player != null && duration != null}
                displayTime={displayTime}
                duration={duration}
                startAt={0}
                endAt={durationSeconds}
                progress={progress}
                handleSeek={handleSeek}
                disableProgress={!player.hasStarted_}
                showFullscreenButton={renderMode !== 'embed' || isIPhone()}
                fullscreen={fullscreen}
                handleFullscreen={handleFullscreen}
                handleToggleStats={handleToggleStats}
                player={player}
                source={source}
                visible={visible}
                setActive={setActive}
                buttonRowRef={mobileButtonRowRef}
              />
              <DesktopControls
                playing={state.playing}
                handlePlay={handlePlay}
                showTime={player != null && duration != null}
                displayTime={displayTime}
                duration={duration}
                startAt={0}
                endAt={durationSeconds}
                progress={progress}
                handleSeek={handleSeek}
                volume={volume}
                handleVolume={handleVolume}
                muted={state.muted}
                handleMute={handleMute}
                playerMuted={player.muted() ?? false}
                showFullscreenButton={renderMode !== 'embed' || isIPhone()}
                fullscreen={fullscreen}
                handleFullscreen={handleFullscreen}
                handleToggleStats={handleToggleStats}
                player={player}
                source={source}
                visible={visible}
                setActive={setActive}
              />
            </Container>
          </Fade>
        </Stack>
      </Box>
    </>
  )
}

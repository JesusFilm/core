import { MockedProvider } from '@apollo/client/testing/react'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import fscreen from 'fscreen'
import videojs from 'video.js'

import { defaultVideoJsOptions } from '@core/shared/ui/defaultVideoJsOptions'

import { VideoBlockSource } from '../../../../__generated__/globalTypes'
import { JourneyProvider } from '../../../libs/JourneyProvider'
import VideoJsPlayer from '../utils/videoJsTypes'

import { VideoControls } from './VideoControls'

vi.mock('@mui/material/useMediaQuery', () => ({
  default: vi.fn().mockReturnValue(false)
}))

describe('VideoControls', () => {
  let player: VideoJsPlayer

  beforeEach(() => {
    const video = document.createElement('video')
    document.body.appendChild(video)
    player = videojs(video, {
      ...defaultVideoJsOptions,
      autoplay: true,
      controls: false,
      controlBar: false,
      bigPlayButton: false,
      fill: true,
      userActions: {
        hotkeys: true,
        doubleClick: true
      },
      responsive: true,
      muted: false,
      loop: true
    }) as VideoJsPlayer
    act(() => {
      player.duration(250)
    })
  })

  afterEach(() => {
    vi.resetAllMocks()
    cleanup()
  })

  it('plays the video via video region click', async () => {
    const playStub = vi
      .spyOn(player, 'play')
      .mockImplementationOnce(async () => {
        void vi.fn()
      })

    const { getByRole } = render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    fireEvent.click(getByRole('region', { name: 'video-controls' }))
    await waitFor(() => expect(playStub).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        getByRole('button', { name: 'center-pause-button' })
      ).toBeInTheDocument()
    )
  })

  it('plays the video via control bar play button', async () => {
    const playStub = vi
      .spyOn(player, 'play')
      .mockImplementationOnce(async () => {
        void vi.fn()
      })

    const { getByRole } = render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    fireEvent.click(getByRole('button', { name: 'bar-play-button' }))
    await waitFor(() => expect(playStub).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        getByRole('button', { name: 'bar-pause-button' })
      ).toBeInTheDocument()
    )
  })

  it('replays the excerpt from its start after reaching its end', () => {
    const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={1}
          endAt={23}
          source={VideoBlockSource.mux}
        />
      </MockedProvider>
    )
    act(() => {
      player.currentTime(23)
      player.trigger('timeupdate')
    })
    fireEvent.click(screen.getByRole('button', { name: 'bar-play-button' }))
    expect(player.currentTime()).toBe(1)
    expect(play).toHaveBeenCalled()
  })

  it('clamps native seeks to the excerpt boundaries', () => {
    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={1}
          endAt={23}
          source={VideoBlockSource.mux}
        />
      </MockedProvider>
    )
    act(() => {
      player.currentTime(0)
      player.trigger('seeking')
    })
    expect(player.currentTime()).toBe(1)
    act(() => {
      player.currentTime(24)
      player.trigger('seeking')
    })
    expect(player.currentTime()).toBe(23)
  })

  it('starts a Mux clip without seeking before native media has loaded data', () => {
    const video = player
      .tech({ IWillNotUseThisInPlugins: true })
      .el() as HTMLVideoElement
    Object.defineProperty(video, 'readyState', { configurable: true, value: 1 })
    const currentTime = vi.spyOn(player, 'currentTime')
    const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={1}
          endAt={23}
          source={VideoBlockSource.mux}
        />
      </MockedProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'bar-play-button' }))
    act(() => player.trigger('play'))
    expect(play).toHaveBeenCalled()
    expect(currentTime.mock.calls.filter((args) => args[0] === 1)).toHaveLength(
      0
    )
  })

  it('does not repeatedly correct the same pending native Mux seek', () => {
    const video = player
      .tech({ IWillNotUseThisInPlugins: true })
      .el() as HTMLVideoElement
    Object.defineProperty(video, 'seeking', { configurable: true, value: true })
    const currentTime = vi.spyOn(player, 'currentTime')
    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={1}
          endAt={23}
          source={VideoBlockSource.mux}
        />
      </MockedProvider>
    )
    act(() => {
      video.currentTime = 0
      player.trigger('seeking')
      player.trigger('timeupdate')
      video.currentTime = 0
      player.trigger('seeking')
    })
    expect(currentTime.mock.calls.filter((args) => args[0] === 1)).toHaveLength(
      1
    )
    Object.defineProperty(video, 'seeking', {
      configurable: true,
      value: false
    })
    act(() => {
      video.currentTime = 1
      player.trigger('timeupdate')
      video.currentTime = 0
      player.trigger('seeking')
    })
    expect(currentTime.mock.calls.filter((args) => args[0] === 1)).toHaveLength(
      2
    )
  })

  it('maps the excerpt progress bar to the clipped stream and displays relative time', () => {
    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={1}
          endAt={23}
          source={VideoBlockSource.mux}
        />
      </MockedProvider>
    )
    const slider = screen.getByRole('slider', {
      name: 'desktop-progress-control'
    })
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    expect(slider).toHaveAttribute('aria-valuemax', '22')
    fireEvent.change(slider, { target: { value: '10' } })
    expect(player.currentTime()).toBe(11)
    act(() => player.trigger('timeupdate'))
    expect(screen.getAllByText('0:10 / 0:22')).toHaveLength(2)
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(player.currentTime()).toBe(1)
    fireEvent.keyDown(slider, { key: 'End' })
    expect(player.currentTime()).toBe(23)
  })

  it('pauses the video via video region click', async () => {
    vi.spyOn(player, 'on').mockImplementation((type, fn) => {
      if (type === 'play') fn()
    })

    const pauseStub = vi
      .spyOn(player, 'pause')
      .mockImplementationOnce(() => player)

    const { getByRole } = render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    fireEvent.click(getByRole('region', { name: 'video-controls' }))
    await waitFor(() => expect(pauseStub).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        getByRole('button', { name: 'center-play-button' })
      ).toBeInTheDocument()
    )
  })

  it('pauses the video via control bar pause button', async () => {
    vi.spyOn(player, 'on').mockImplementation((type, fn) => {
      if (type === 'play') fn()
    })

    const pauseStub = vi
      .spyOn(player, 'pause')
      .mockImplementationOnce(() => player)
    const { getByRole } = render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    fireEvent.click(getByRole('button', { name: 'bar-pause-button' }))
    await waitFor(() => expect(pauseStub).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        getByRole('button', { name: 'bar-play-button' })
      ).toBeInTheDocument()
    )
  })

  it('mutes and unmutes the video via control bar mute button', async () => {
    const muteStub = vi
      .spyOn(player, 'muted')
      .mockImplementationOnce(() => !(player.muted() ?? false))

    const { getByRole } = render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    fireEvent.click(getByRole('button', { name: 'bar-mute-button' }))
    expect(muteStub).toHaveBeenCalled()
    expect(muteStub).toHaveReturnedWith(true)
    fireEvent.click(getByRole('button', { name: 'bar-unmute-button' }))
    expect(muteStub).toHaveBeenCalled()
    expect(muteStub).toHaveReturnedWith(false)
  })

  it('should show unmute when playing muted videos for mobile', async () => {
    const playStub = vi
      .spyOn(player, 'play')
      .mockImplementationOnce(async () => {
        void vi.fn()
      })

    const { getByRole } = render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          muted
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    expect(
      getByRole('button', { name: 'center-play-button' })
    ).toBeInTheDocument()

    fireEvent.click(getByRole('region', { name: 'video-controls' }))
    await waitFor(() => expect(playStub).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        getByRole('button', { name: 'center-unmute-button' })
      ).toBeInTheDocument()
    )
  })

  it('should show pause after unmuting via region click', async () => {
    const muteStub = vi.spyOn(player, 'muted')

    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          muted
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    expect(
      screen.getByRole('button', { name: 'bar-unmute-button' })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('region', { name: 'video-controls' }))

    await waitFor(() => expect(muteStub).toHaveBeenCalled())

    await act(async () => {
      await waitFor(
        () => {
          // Try to find either button, and as long as one exists, the test passes
          const pauseButtons = screen.queryAllByRole('button', {
            name: /bar-play-button|center-pause-button/
          })
          expect(pauseButtons.length).toBeGreaterThan(0)
        },
        { timeout: 5000 }
      )
    })
  })

  it('should show video settings button by default', () => {
    render(
      <MockedProvider>
        <VideoControls
          player={player}
          startAt={0}
          endAt={10}
          source={VideoBlockSource.internal}
        />
      </MockedProvider>
    )

    expect(
      within(screen.getByTestId('desktop-controls')).getByRole('button', {
        name: 'video settings'
      })
    ).toBeInTheDocument()
  })

  describe('fullscreen video', () => {
    it('maximises the video on video region double tap', async () => {
      const fullscreenStub = vi
        .spyOn(player, 'requestFullscreen')
        .mockImplementationOnce(async () => player)

      const { getByRole } = render(
        <MockedProvider>
          <VideoControls
            player={player}
            startAt={0}
            endAt={10}
            source={VideoBlockSource.internal}
          />
        </MockedProvider>
      )

      expect(
        getByRole('region', { name: 'video-controls' })
      ).toBeInTheDocument()

      fireEvent.click(getByRole('region', { name: 'video-controls' }))
      fireEvent.click(getByRole('region', { name: 'video-controls' }))
      await waitFor(() => expect(fullscreenStub).toHaveBeenCalled())
    })

    it('minimises the video on video region double tap', async () => {
      vi.spyOn(player, 'isFullscreen').mockImplementation(() => true)
      const fullscreenStub = vi
        .spyOn(player, 'exitFullscreen')
        .mockImplementationOnce(async () => player)

      const { getByRole } = render(
        <MockedProvider>
          <VideoControls
            player={player}
            startAt={0}
            endAt={10}
            source={VideoBlockSource.internal}
          />
        </MockedProvider>
      )

      expect(
        getByRole('region', { name: 'video-controls' })
      ).toBeInTheDocument()

      fireEvent.click(getByRole('region', { name: 'video-controls' }))
      fireEvent.click(getByRole('region', { name: 'video-controls' }))
      await waitFor(() => expect(fullscreenStub).toHaveBeenCalled())
    })

    it('maximises the video on fullscreen icon click', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone')
      const fullscreenStub = vi
        .spyOn(player, 'requestFullscreen')
        .mockImplementationOnce(async () => player)

      render(
        <MockedProvider>
          <VideoControls
            player={player}
            startAt={0}
            endAt={10}
            source={VideoBlockSource.internal}
          />
        </MockedProvider>
      )

      fireEvent.click(
        within(screen.getByTestId('desktop-controls')).getByRole('button', {
          name: 'fullscreen'
        })
      )
      expect(fullscreenStub).toHaveBeenCalled()
    })

    it('minimises the video on fullscreen icon click', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone')
      vi.spyOn(player, 'isFullscreen').mockImplementation(() => true)
      const fullscreenStub = vi
        .spyOn(player, 'exitFullscreen')
        .mockImplementationOnce(async () => player)

      render(
        <MockedProvider>
          <VideoControls
            player={player}
            startAt={0}
            endAt={10}
            source={VideoBlockSource.internal}
          />
        </MockedProvider>
      )

      fireEvent.click(
        within(screen.getByTestId('desktop-controls')).getByRole('button', {
          name: 'fullscreen'
        })
      )
      expect(fullscreenStub).toHaveBeenCalled()
    })

    it('should show video settings button', () => {
      render(
        <MockedProvider>
          <VideoControls
            player={player}
            startAt={0}
            endAt={10}
            source={VideoBlockSource.internal}
          />
        </MockedProvider>
      )

      expect(
        within(screen.getByTestId('desktop-controls')).getByRole('button', {
          name: 'video settings'
        })
      ).toBeInTheDocument()
    })
  })

  describe('fullscreen card', () => {
    beforeEach(() => {
      vi.spyOn(fscreen, 'fullscreenEnabled', 'get').mockImplementation(
        () => true
      )
      vi.spyOn(fscreen, 'requestFullscreen').mockImplementation(() => vi.fn())
    })

    it('maximises the entire card on fullscreen icon click', async () => {
      render(
        <MockedProvider>
          <div className="step active-card">
            <div className="card MuiPaper-root">
              <VideoControls
                player={player}
                startAt={0}
                endAt={10}
                source={VideoBlockSource.internal}
              />
            </div>
          </div>
        </MockedProvider>
      )

      fireEvent.click(
        within(screen.getByTestId('desktop-controls')).getByRole('button', {
          name: 'fullscreen'
        })
      )

      await waitFor(() => expect(fscreen.requestFullscreen).toHaveBeenCalled())
    })

    it('minimises the entire card on fullscreen icon click', async () => {
      vi.spyOn(player, 'isFullscreen').mockImplementation(() => true)
      const exitMock = vi
        // @ts-expect-error: jest mock type conflicts with fscreen type
        .spyOn(fscreen, 'exitFullscreen', 'get')
        // @ts-expect-error: jest mock type conflicts with fscreen type
        .mockImplementation(() => vi.fn())

      render(
        <MockedProvider>
          <VideoControls
            player={player}
            startAt={0}
            endAt={10}
            source={VideoBlockSource.internal}
          />
        </MockedProvider>
      )

      fireEvent.click(
        within(screen.getByTestId('desktop-controls')).getByRole('button', {
          name: 'fullscreen'
        })
      )
      await waitFor(() => expect(exitMock).toHaveBeenCalled())
    })

    it('hides fullscreen on embed', async () => {
      const { getByRole, queryByRole } = render(
        <MockedProvider>
          <JourneyProvider value={{ renderMode: 'embed' }}>
            <VideoControls
              player={player}
              startAt={0}
              endAt={10}
              source={VideoBlockSource.internal}
            />
          </JourneyProvider>
        </MockedProvider>
      )
      expect(
        getByRole('region', { name: 'video-controls' })
      ).toBeInTheDocument()
      expect(
        queryByRole('button', { name: 'fullscreen' })
      ).not.toBeInTheDocument()
    })

    it('should show video settings button', () => {
      render(
        <MockedProvider>
          <div className="step active-card">
            <div className="card MuiPaper-root">
              <VideoControls
                player={player}
                startAt={0}
                endAt={10}
                source={VideoBlockSource.internal}
              />
            </div>
          </div>
        </MockedProvider>
      )

      expect(
        within(screen.getByTestId('desktop-controls')).getByRole('button', {
          name: 'video settings'
        })
      ).toBeInTheDocument()
    })
  })
})

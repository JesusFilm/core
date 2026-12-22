import { MockedProvider } from '@apollo/client/testing/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { VideoBlockSource } from '../../../__generated__/globalTypes'
import type { TreeBlock } from '../../libs/block'
import { EditorProvider } from '../../libs/EditorProvider'
import { JourneyProvider } from '../../libs/JourneyProvider'

import { VideoFields } from './__generated__/VideoFields'

import { Video } from '.'

vi.mock('@mui/material/useMediaQuery', () => ({
  __esModule: true,
  default: () => true
}))

const block: TreeBlock<VideoFields> = {
  __typename: 'VideoBlock',
  id: 'video0.id',
  parentBlockId: '',
  parentOrder: 0,
  autoplay: false,
  startAt: 10,
  endAt: null,
  muted: null,
  posterBlockId: 'posterBlockId',
  fullsize: null,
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
        name: [{ __typename: 'LanguageName', value: 'English', primary: true }]
      }
    }
  },
  customizable: null,
  notes: null,
  children: [
    {
      id: 'posterBlockId',
      __typename: 'ImageBlock',
      src: 'https://images.unsplash.com/photo-1508363778367-af363f107cbb?ixlib=rb-1.2.1&q=80&fm=jpg&crop=entropy&cs=tinysrgb&dl=chester-wade-hLP7lVm4KUE-unsplash.jpg&w=1920',
      alt: 'random image from unsplash',
      width: 1600,
      height: 1067,
      blurhash: 'L9AS}j^-0dVC4Tq[=~PATeXSV?aL',
      parentBlockId: 'video0.id',
      parentOrder: 0,
      scale: null,
      focalLeft: 50,
      focalTop: 50,
      customizable: null,
      children: []
    }
  ]
}

describe('Video', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should render internal video', () => {
    render(
      <MockedProvider>
        <Video {...block} />
      </MockedProvider>
    )
    const sourceTag = screen
      .getByTestId('JourneysVideo-video0.id')
      .querySelector('.vjs-tech source')
    expect(sourceTag?.getAttribute('src')).toBe(
      'https://arc.gt/hls/2_0-FallingPlates/529'
    )
    expect(sourceTag?.getAttribute('type')).toBe('application/x-mpegURL')
  })

  it('should render a YouTube video', () => {
    render(
      <MockedProvider>
        <Video
          {...block}
          source={VideoBlockSource.youTube}
          videoId="videoId"
          mediaVideo={{
            __typename: 'YouTube',
            id: 'videoId'
          }}
        />
      </MockedProvider>
    )
    const sourceTag = screen
      .getByTestId('JourneysVideo-video0.id')
      .querySelector('.vjs-tech source')
    expect(sourceTag?.getAttribute('src')).toBe(
      'https://www.youtube.com/embed/videoId?start=10&end=10000'
    )
    expect(sourceTag?.getAttribute('type')).toBe('video/youtube')
  })

  it('should render mux video', () => {
    render(
      <MockedProvider>
        <Video
          {...block}
          source={VideoBlockSource.mux}
          videoId="videoId"
          startAt={null}
          mediaVideo={{
            __typename: 'MuxVideo',
            id: 'videoId',
            assetId: 'videoId',
            playbackId: 'videoId'
          }}
        />
      </MockedProvider>
    )
    const sourceTag = screen
      .getByTestId('JourneysVideo-video0.id')
      .querySelector('.vjs-tech source')
    expect(sourceTag?.getAttribute('src')).toBe(
      `https://stream.mux.com/videoId.m3u8?asset_start_time=${0}&asset_end_time=${10000}`
    )
    expect(sourceTag?.getAttribute('type')).toBe('application/x-mpegURL')
  })

  it('should render mux video with startAt and endAt', () => {
    const endAt = 50

    render(
      <MockedProvider>
        <Video
          {...block}
          source={VideoBlockSource.mux}
          videoId="videoId"
          endAt={endAt}
          mediaVideo={{
            __typename: 'MuxVideo',
            id: 'videoId',
            assetId: 'videoId',
            playbackId: 'videoId'
          }}
        />
      </MockedProvider>
    )
    const sourceTag = screen
      .getByTestId('JourneysVideo-video0.id')
      .querySelector('.vjs-tech source')
    expect(sourceTag?.getAttribute('src')).toBe(
      `https://stream.mux.com/videoId.m3u8?asset_start_time=${block.startAt}&asset_end_time=${endAt}`
    )
    expect(sourceTag?.getAttribute('type')).toBe('application/x-mpegURL')
  })

  it.each([
    { startAt: 36, seek: 1, duration: 22 },
    { startAt: 37, seek: 2, duration: 21 }
  ])(
    'starts a Mux excerpt at $startAt seconds and displays only its duration',
    async ({ startAt, seek, duration }) => {
      const canPlayTypeSpy = vi
        .spyOn(HTMLMediaElement.prototype, 'canPlayType')
        .mockReturnValue('probably')
      const master =
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=640x360\nvideo.m3u8'
      const full =
        '#EXTM3U\n' +
        Array.from(
          { length: 12 },
          (_, index) => `#EXTINF:5,\nhttps://media.example.com/${index}.m4s`
        ).join('\n') +
        '\n#EXT-X-ENDLIST'
      const clip =
        '#EXTM3U\n' +
        [7, 8, 9, 10, 11]
          .map((index) => `#EXTINF:5,\nhttps://media.example.com/${index}.m4s`)
          .join('\n') +
        '\n#EXT-X-ENDLIST'
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input) => {
          const url = new URL(
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url
          )
          const clipped = url.searchParams.has('asset_start_time')
          return new Response(
            url.pathname.endsWith('/video.m3u8')
              ? clipped
                ? clip
                : full
              : master.replace('video.m3u8', `video.m3u8${url.search}`)
          )
        })

      try {
        render(
          <MockedProvider>
            <Video
              {...block}
              source={VideoBlockSource.mux}
              videoId="videoId"
              startAt={startAt}
              endAt={58}
              mediaVideo={{
                __typename: 'MuxVideo',
                id: 'videoId',
                assetId: 'videoId',
                playbackId: 'videoId'
              }}
            />
          </MockedProvider>
        )

        await waitFor(
          () =>
            expect(
              screen.getByRole('slider', { name: 'mobile-progress-control' })
            ).toHaveAttribute('aria-valuemax', String(duration)),
          { timeout: 1000 }
        )
        const video = document.querySelector('video')!
        Object.defineProperty(video, 'readyState', {
          configurable: true,
          value: 4
        })
        Object.defineProperty(video, 'duration', {
          configurable: true,
          value: 25
        })
        act(() => {
          fireEvent.loadedMetadata(video)
          fireEvent.canPlay(video)
          fireEvent.seeked(video)
        })
        await waitFor(() => expect(video.currentTime).toBe(seek))
        expect(
          screen.getByRole('slider', { name: 'mobile-progress-control' })
        ).toHaveAttribute('aria-valuemin', '0')
        expect(screen.getAllByText(`0:00 / 0:${duration}`)).toHaveLength(2)
        expect(video.querySelector('source')).toHaveAttribute(
          'src',
          `https://stream.mux.com/videoId.m3u8?asset_start_time=${startAt}&asset_end_time=58`
        )
      } finally {
        fetchSpy.mockRestore()
        canPlayTypeSpy.mockRestore()
      }
    }
  )

  it('covers unavailable clip timing without hiding the native media element and lets the viewer retry', async () => {
    const canPlayTypeSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'canPlayType')
      .mockReturnValue('probably')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Network unavailable'))
    try {
      render(
        <MockedProvider>
          <Video
            {...block}
            source={VideoBlockSource.mux}
            startAt={36}
            endAt={58}
            mediaVideo={{
              __typename: 'MuxVideo',
              id: 'sample',
              assetId: 'sample',
              playbackId: 'sample'
            }}
          />
        </MockedProvider>
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Something went wrong. Please try again.'
      )
      expect(screen.getByTestId('video-container')).toBeVisible()
      expect(screen.getByTestId('video-start-cover')).toBeVisible()
      expect(
        screen.queryByRole('slider', { name: 'mobile-progress-control' })
      ).not.toBeInTheDocument()

      fetchSpy.mockImplementation(
        async (input) =>
          new Response(
            (typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.href
                : input.url
            ).includes('asset_start_time')
              ? '#EXTM3U\n#EXTINF:25,\nhttps://media.example.com/clip.m4s'
              : '#EXTM3U\n#EXTINF:35,\nhttps://media.example.com/intro.m4s\n#EXTINF:25,\nhttps://media.example.com/clip.m4s'
          )
      )
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
      await waitFor(() =>
        expect(
          screen.getByRole('slider', { name: 'mobile-progress-control' })
        ).toHaveAttribute('aria-valuemax', '22')
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    } finally {
      fetchSpy.mockRestore()
      canPlayTypeSpy.mockRestore()
    }
  })

  it('should render poster block image', () => {
    render(
      <MockedProvider>
        <Video {...block} />
      </MockedProvider>
    )
    const posterBlockImage = screen.getByRole('img')
    expect(posterBlockImage).toHaveAttribute(
      'alt',
      'random image from unsplash'
    )
  })

  it('should render video image when posterBlockId is null', () => {
    render(
      <MockedProvider>
        <Video {...block} posterBlockId={null} />
      </MockedProvider>
    )
    const videoImage = screen.getByRole('img')
    // video image alt is set to video image
    expect(videoImage).toHaveAttribute('alt', 'video image')
  })

  it('should not render an image if videoId is null', () => {
    render(
      <MockedProvider>
        <Video {...block} videoId={null} />
      </MockedProvider>
    )
    expect(screen.getByTestId('VideocamRoundedIcon')).toHaveClass(
      'MuiSvgIcon-root'
    )
  })

  it('should not render video image if source is YouTube and not in Next Steps Admin', () => {
    render(
      <MockedProvider>
        <Video
          {...block}
          source={VideoBlockSource.youTube}
          videoId="videoId"
          posterBlockId={null}
        />
      </MockedProvider>
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('should render video image if source is YouTube and in Next Steps Admin', () => {
    render(
      <JourneyProvider value={{ renderMode: 'admin' }}>
        <Video
          {...block}
          source={VideoBlockSource.youTube}
          image="https://i.ytimg.com/vi/id/hqdefault.jpg"
          posterBlockId={null}
        />
      </JourneyProvider>
    )
    const videoImage = screen.getByRole('img')
    // video image alt is set to video image
    expect(videoImage).toHaveAttribute('alt', 'video image')
  })

  it('should render video image if source is YouTube and render mode is customize', () => {
    render(
      <JourneyProvider value={{ renderMode: 'customize' }}>
        <Video
          {...block}
          source={VideoBlockSource.youTube}
          image="https://i.ytimg.com/vi/id/hqdefault.jpg"
          posterBlockId={null}
        />
      </JourneyProvider>
    )
    const videoImage = screen.getByRole('img')
    expect(videoImage).toHaveAttribute('alt', 'video image')
  })
})

describe.skip('Admin Video', () => {
  it('should select video on click', () => {
    const { getByRole, getByTestId } = render(
      <MockedProvider mocks={[]}>
        <EditorProvider
          initialState={{
            selectedBlock: {
              id: 'card0.id',
              __typename: 'CardBlock',
              parentBlockId: 'step0.id',
              parentOrder: 0,
              coverBlockId: null,
              backgroundColor: null,
              themeMode: null,
              themeName: null,
              fullscreen: false,
              backdropBlur: null,
              eventLabel: null,
              children: [block],
              showAssistant: null,
              expandChatByDefault: null
            }
          }}
        >
          <Video {...block} />
        </EditorProvider>
      </MockedProvider>
    )
    const video = getByRole('region', { name: 'Video Player' })

    fireEvent.click(getByTestId('JourneysVideo-video0.id'))
    expect(getByTestId('JourneysVideo-video0.id')).toHaveStyle(
      'outline: 2px solid #C52D3A'
    )
    expect(video).toHaveClass('vjs-paused')
  })

  it('should set container to 16:9', () => {
    const { getByTestId } = render(<Video {...block} />)

    // Expect container to have 16:9 aspect ratio
    expect(getByTestId('video-container')).toHaveStyle('position: absolute')
    expect(getByTestId('video-container')).toHaveStyle(
      'margin-left: calc((100vh * 16 / 9) * -0.355)'
    )
    expect(getByTestId('video-container')).toHaveStyle('overflow: hidden')

    // Jest height/width are not rendered by jest dom for testing
  })
})

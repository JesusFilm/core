import Box from '@mui/material/Box'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement, SyntheticEvent, useEffect, useState } from 'react'

import { setBeaconPageViewed } from '@core/journeys/ui/beaconHooks'
import { TreeBlock } from '@core/journeys/ui/block'
import { useEditor } from '@core/journeys/ui/EditorProvider'
import MediaStrip1Icon from '@core/shared/ui/icons/MediaStrip1'
import Upload1Icon from '@core/shared/ui/icons/Upload1'
import YoutubeIcon from '@core/shared/ui/icons/Youtube'
import { TabPanel, tabA11yProps } from '@core/shared/ui/TabPanel'

import { BlockFields_VideoBlock as VideoBlock } from '../../../../../../../__generated__/BlockFields'
import { VideoBlockUpdateInput } from '../../../../../../../__generated__/globalTypes'
import { useMuxVideoUpload } from '../../../../../MuxVideoUploadProvider'
import { isUploadActive } from '../../../../../MuxVideoUploadProvider/utils/isUploadActive'
import { Drawer } from '../Drawer'

import { VideoFromLocal } from './VideoFromLocal'

const VideoDetails = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Editor/VideoLibrary/VideoDetails/VideoDetails" */ './VideoDetails'
    ).then((mod) => mod.VideoDetails),
  { ssr: false }
)

const VideoFromMux = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Editor/VideoLibrary/VideoFromMux/VideoFromMux" */ './VideoFromMux'
    ).then((mod) => mod.VideoFromMux),
  { ssr: false }
)

const VideoFromYouTube = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Editor/VideoLibrary/VideoFromYouTube/VideoFromYouTube" */ './VideoFromYouTube'
    ).then((mod) => mod.VideoFromYouTube),
  { ssr: false }
)

interface VideoLibraryProps {
  open: boolean
  onClose?: () => void
  selectedBlock?: TreeBlock<VideoBlock> | null
  onSelect?: (
    block: VideoBlockUpdateInput,
    shouldFocus?: boolean,
    actionContext?: Record<string, unknown>
  ) => void
}

const LIBRARY_TAB = 0
const YOUTUBE_TAB = 1
const UPLOAD_TAB = 2

export function VideoLibrary({
  open,
  onClose,
  selectedBlock,
  onSelect: handleSelect
}: VideoLibraryProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const [openVideoDetails, setOpenVideoDetails] = useState(
    selectedBlock?.videoId != null && open
  )

  const {
    state: { selectedBlock: editorSelectedBlock }
  } = useEditor()

  const { getUploadStatus, cancelUploadForBlock } = useMuxVideoUpload()
  const uploadStatus = getUploadStatus(selectedBlock?.id ?? '')
  const { enqueueSnackbar } = useSnackbar()

  const [activeTab, setActiveTab] = useState(
    uploadStatus != null ? UPLOAD_TAB : LIBRARY_TAB
  )

  const router = useRouter()

  useEffect(() => {
    setOpenVideoDetails(selectedBlock?.videoId != null && open)
  }, [open, selectedBlock?.videoId])

  const TabParams = {
    [LIBRARY_TAB]: 'video-library',
    [YOUTUBE_TAB]: 'video-youtube',
    [UPLOAD_TAB]: 'video-upload'
  }

  function setRoute(param: string): void {
    void router.push({ query: { ...router.query, param } }, undefined, {
      shallow: true
    })
    router.events.on('routeChangeComplete', () => {
      setBeaconPageViewed(param)
    })
  }

  const handleChange = (
    _event: SyntheticEvent<Element, Event>,
    newValue: number
  ): void => {
    setActiveTab(newValue)
    const route: 'video-library' | 'video-youtube' | 'video-upload' =
      TabParams[newValue]
    if (route != null) setRoute(route)
  }

  const onSelect = (
    block: VideoBlockUpdateInput,
    shouldCloseDrawer = true,
    actionContext?: Record<string, unknown>
  ): void => {
    // Never re-focus the block on a library select: the block whose properties
    // are being edited is already in view, so focusing would slide the canvas
    // back and shift the card behind this secondary drawer. Closing the drawer
    // is handled separately via shouldCloseDrawer.
    const shouldFocus = false

    // use editor provider selected block as this accounts for background videos where the video block does not yet exist, hence the selectedBlock prop is null
    if (editorSelectedBlock != null) {
      const activeUpload = getUploadStatus(editorSelectedBlock.id)
      const isActive = isUploadActive(activeUpload)
      // Only announce a cancellation for user-driven selects (Select / Apply,
      // which pass shouldCloseDrawer=true). A natural upload completion calls
      // onSelect with shouldCloseDrawer=false while the task is still mid-flight
      // (onComplete fires before the 'completed' status commits), so without
      // this guard a successful upload would show a false "cancelled" message.
      if (isActive && shouldCloseDrawer) {
        enqueueSnackbar(t('Video upload cancelled'), {
          variant: 'info',
          preventDuplicate: true
        })
      }
      cancelUploadForBlock(editorSelectedBlock)
    }

    if (actionContext != null) handleSelect?.(block, shouldFocus, actionContext)
    else handleSelect?.(block, shouldFocus)
    setOpenVideoDetails(false)
    // close the outer Video Library drawer when the select originated from a
    // user-driven commit (Select / Apply). Background paths such as MUX upload
    // completion pass shouldCloseDrawer=false to keep the library open.
    if (shouldCloseDrawer) onClose?.()
  }

  const handleVideoDetailsClose = (closeParent?: boolean): void => {
    if (selectedBlock?.source === 'mux') {
      setActiveTab(UPLOAD_TAB)
      setRoute(TabParams[UPLOAD_TAB])
    } else if (selectedBlock?.source === 'internal') {
      setActiveTab(LIBRARY_TAB)
      setRoute(TabParams[LIBRARY_TAB])
    } else if (selectedBlock?.source === 'youTube') {
      setActiveTab(YOUTUBE_TAB)
      setRoute(TabParams[YOUTUBE_TAB])
    }
    setOpenVideoDetails(false)
    if (closeParent === true) onClose?.()
  }

  return (
    <>
      <Drawer title={t('Video Library')} open={open} onClose={onClose}>
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
          <Box
            sx={{
              borderBottom: 1,
              borderColor: 'divider',
              width: '100%',
              height: 73,
              flexShrink: 0,
              backgroundColor: (theme) => theme.palette.background.paper
            }}
            data-testid="VideoLibrary"
          >
            <Tabs
              value={activeTab}
              onChange={handleChange}
              aria-label="video library tabs"
            >
              <Tab
                icon={<MediaStrip1Icon />}
                label={t('Library')}
                {...tabA11yProps('video-from-local', LIBRARY_TAB)}
                sx={{ flexGrow: 1 }}
              />
              <Tab
                icon={<YoutubeIcon />}
                label={t('YouTube')}
                {...tabA11yProps('video-from-youtube', YOUTUBE_TAB)}
                sx={{ flexGrow: 1 }}
              />
              <Tab
                icon={<Upload1Icon />}
                label={t('Upload')}
                {...tabA11yProps('video-from-mux', UPLOAD_TAB)}
                sx={{ flexGrow: 1 }}
              />
            </Tabs>
          </Box>

          <Box
            sx={{
              width: '100%',
              flex: 1,
              minHeight: 0,
              overflowY: 'auto'
            }}
          >
            <TabPanel
              name="video-from-local"
              value={activeTab}
              index={LIBRARY_TAB}
              sx={{ flexGrow: 1, overflow: 'auto' }}
            >
              <VideoFromLocal onSelect={onSelect} />
            </TabPanel>
            <TabPanel
              name="video-from-youtube"
              value={activeTab}
              index={YOUTUBE_TAB}
              sx={{ flexGrow: 1, overflow: 'auto' }}
              unmountUntilVisible
            >
              <VideoFromYouTube onSelect={onSelect} />
            </TabPanel>
            <TabPanel
              name="video-from-mux"
              value={activeTab}
              index={UPLOAD_TAB}
              sx={{ flexGrow: 1, overflow: 'auto' }}
              unmountUntilVisible
            >
              <VideoFromMux onSelect={onSelect} videoBlock={selectedBlock} />
            </TabPanel>
          </Box>
        </Box>
      </Drawer>
      {selectedBlock?.videoId != null && uploadStatus == null && (
        <VideoDetails
          key={selectedBlock.videoId}
          id={selectedBlock.videoId}
          open={openVideoDetails}
          source={selectedBlock.source}
          onClose={handleVideoDetailsClose}
          onSelect={onSelect}
          activeVideoBlock={selectedBlock}
        />
      )}
    </>
  )
}

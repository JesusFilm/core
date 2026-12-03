import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'

import { v4 as uuidv4 } from 'uuid'

import { TreeBlock } from '@core/journeys/ui/block'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import Grid1Icon from '@core/shared/ui/icons/Grid1'
import Trash2Icon from '@core/shared/ui/icons/Trash2'

import { BlockDeleteForCoverImage } from '../../../../../../../../__generated__/BlockDeleteForCoverImage'
import { BlockFields_VideoBlock as VideoBlock } from '../../../../../../../../__generated__/BlockFields'
import {
  VideoBlockSource,
  VideoBlockUpdateInput
} from '../../../../../../../../__generated__/globalTypes'
import { Drawer } from '../../Drawer'
import { LocalDetails } from '../VideoFromLocal/LocalDetails'
import { MuxDetails } from '../VideoFromMux/MuxDetails'
import { YouTubeDetails } from '../VideoFromYouTube/YouTubeDetails'

export interface VideoDetailsProps {
  open: boolean
  id: string
  onClose: (closeParent?: boolean) => void
  onSelect: (
    block: VideoBlockUpdateInput,
    shouldCloseDrawer?: boolean,
    actionContext?: Record<string, unknown>
  ) => void
  source: VideoBlockSource
  activeVideoBlock?: TreeBlock<VideoBlock>
  /** Mux playbackId for the previewed video. Avoids a redundant fetch when the caller already has it. */
  playbackId?: string | null
}

export const BLOCK_DELETE_FOR_COVER_IMAGE = gql`
  mutation BlockDeleteForCoverImage(
    $blockDeleteId: ID!
    $journeyId: ID!
    $parentBlockId: ID
  ) {
    blockDelete(
      id: $blockDeleteId
      journeyId: $journeyId
      parentBlockId: $parentBlockId
    ) {
      id
      parentOrder
    }
  }
`

export function VideoDetails({
  open,
  id,
  onClose,
  onSelect,
  source,
  activeVideoBlock,
  playbackId
}: VideoDetailsProps): ReactElement {
  const [blockDeleteForCoverImage] = useMutation<BlockDeleteForCoverImage>(
    BLOCK_DELETE_FOR_COVER_IMAGE
  )
  const { journey } = useJourney()
  const { t } = useTranslation('apps-journeys-admin')

  const handleSelect = (
    block: VideoBlockUpdateInput,
    shouldCloseDrawer?: boolean
  ): void => {
    onSelect(block, shouldCloseDrawer)
  }

  const handleClearVideo = async (): Promise<void> => {
    const actionContext = { adminActionId: uuidv4() }
    if (
      activeVideoBlock?.id != null &&
      activeVideoBlock?.posterBlockId != null
    ) {
      await blockDeleteForCoverImage({
        context: actionContext,
        variables: {
          blockDeleteId: activeVideoBlock.posterBlockId,
          journeyId: journey?.id,
          parentBlockId: activeVideoBlock.id
        }
      })
    }
    onSelect(
      {
        videoId: null,
        videoVariantLanguageId: null,
        posterBlockId: null,
        source: VideoBlockSource.internal,
        startAt: null,
        endAt: null
      },
      false,
      actionContext
    )
  }

  // playbackId is a Mux-only concern, so it is forwarded exclusively into the
  // MuxDetails branch. LocalDetails and YouTubeDetails receive a narrower prop
  // set that omits playbackId entirely.
  const sharedDetailsProps: Pick<
    VideoDetailsProps,
    'id' | 'open' | 'onSelect' | 'activeVideoBlock'
  > = {
    id,
    open,
    onSelect: handleSelect,
    activeVideoBlock
  }

  function renderDetails(): ReactElement {
    const key = activeVideoBlock?.videoId
    if (source === VideoBlockSource.mux)
      return (
        <MuxDetails key={key} {...sharedDetailsProps} playbackId={playbackId} />
      )
    if (source === VideoBlockSource.youTube)
      return <YouTubeDetails key={key} {...sharedDetailsProps} />
    return <LocalDetails key={key} {...sharedDetailsProps} />
  }

  return (
    <Drawer
      title={t('Video Details')}
      open={open}
      onClose={() => {
        onClose(true)
      }}
    >
      <Stack sx={{ display: 'flex', justifyContent: 'center' }}>
        {activeVideoBlock != null && (
          <Stack
            direction="row"
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              px: 6,
              pt: 4
            }}
          >
            <Button
              startIcon={<Grid1Icon />}
              size="small"
              onClick={() => onClose(false)}
            >
              {t('Change Video')}
            </Button>
            <IconButton
              onClick={handleClearVideo}
              size="small"
              aria-label="clear-video"
            >
              <Trash2Icon />
            </IconButton>
          </Stack>
        )}
        <Box
          sx={{
            flexGrow: 1,
            overflow: 'auto',
            mt: activeVideoBlock != null ? -6 : 0
          }}
        >
          {/* render conditional to unmount details content if not open */}
          {open && renderDetails()}
        </Box>
      </Stack>
    </Drawer>
  )
}

export default VideoDetails

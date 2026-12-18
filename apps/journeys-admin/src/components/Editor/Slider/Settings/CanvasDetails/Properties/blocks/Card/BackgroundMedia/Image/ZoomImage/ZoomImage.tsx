import ZoomInIcon from '@mui/icons-material/ZoomIn'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { ReactElement, useEffect, useState } from 'react'

import { BlockFields_ImageBlock as ImageBlock } from '../../../../../../../../../../../../__generated__/BlockFields'
import { ImageBlockUpdateInput } from '../../../../../../../../../../../../__generated__/globalTypes'
import { useEditorSnapshotGeneration } from '../../../../../../../../../../../libs/useAdminJourneyQuery/editorSnapshot'
import { PropertiesSlider } from '../controls'

interface ZoomImageProps {
  imageBlock?: ImageBlock | null
  updateImageBlock: (input: ImageBlockUpdateInput) => void
}

export function ZoomImage({
  imageBlock,
  updateImageBlock
}: ZoomImageProps): ReactElement {
  const snapshotGeneration = useEditorSnapshotGeneration()
  const [pendingGesture, setPendingGesture] = useState(false)
  const [zoom, setZoom] = useState<number>(
    imageBlock?.scale == null ? 1.0 : imageBlock.scale / 100
  )

  useEffect(() => {
    setZoom(imageBlock?.scale == null ? 1.0 : imageBlock.scale / 100)
  }, [imageBlock?.id, imageBlock?.scale, snapshotGeneration])

  useEffect(() => {
    setPendingGesture(false)
  }, [imageBlock?.id, snapshotGeneration])

  function handleGestureCancel(): void {
    setZoom(imageBlock?.scale == null ? 1.0 : imageBlock.scale / 100)
    setPendingGesture(false)
  }

  const handleSliderChange = (_: Event, newValue: number) => {
    setPendingGesture(true)
    const zoomFactorRounded = Math.round(newValue * 10) / 10
    setZoom(zoomFactorRounded)
  }

  const handleSliderChangeCommitted = (_: Event, newValue: number) => {
    const zoomPercentage = Math.round(newValue * 100)

    updateImageBlock({
      src: imageBlock?.src,
      scale: zoomPercentage
    })
    setPendingGesture(false)
  }

  return (
    <>
      {imageBlock?.src != null && (
        <Stack
          data-editor-dirty={pendingGesture}
          direction="row"
          spacing={3}
          sx={{
            alignItems: 'center'
          }}
        >
          <ZoomInIcon
            sx={{ color: 'text.secondary', fontSize: 24 }}
            aria-label="Zoom in"
          />
          <PropertiesSlider
            key={`${imageBlock.id}:${snapshotGeneration}`}
            value={zoom}
            min={1.0}
            max={2.0}
            step={0.1}
            onGestureCancel={handleGestureCancel}
            onChange={handleSliderChange}
            onChangeCommitted={handleSliderChangeCommitted}
            ariaLabel="Zoom slider"
          />
          <Typography
            sx={{
              width: 52,
              height: 32,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              color: 'text.primary',
              backgroundColor: 'background.paper'
            }}
            aria-label="Zoom percentage"
          >
            {zoom.toFixed(1)} ×
          </Typography>
        </Stack>
      )}
    </>
  )
}

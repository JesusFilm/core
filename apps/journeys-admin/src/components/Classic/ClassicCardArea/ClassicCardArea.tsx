import Box from '@mui/material/Box'
import { type ReactElement, useEffect, useRef, useState } from 'react'

import { ClassicBlockControls } from '../ClassicBlockControls'
import { ClassicCanvas } from '../ClassicCanvas'
import { ClassicMap } from '../ClassicMap'
import { ClassicMapButton } from '../ClassicMapButton'
import { ClassicStepCounter } from '../ClassicStepCounter'
import { ClassicSwipe } from '../ClassicSwipe'

import { getClassicCardRect } from './utils/getClassicCardRect'

interface Size {
  width: number
  height: number
}

/**
 * Everything in the classic editor's card area: the card, which swipes
 * between steps, the step counter above it, the selected block's controls
 * beside it, the map button and the full-screen map that button opens.
 */
export function ClassicCardArea(): ReactElement {
  const areaRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })

  useEffect(() => {
    const area = areaRef.current
    if (area == null) return

    function handleResize(): void {
      if (area == null) return
      setSize({ width: area.clientWidth, height: area.clientHeight })
    }
    handleResize()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', handleResize)
      return () => window.removeEventListener('resize', handleResize)
    }
    const observer = new ResizeObserver(handleResize)
    observer.observe(area)
    return () => observer.disconnect()
  }, [])

  const cardRect = getClassicCardRect(size)

  return (
    <Box
      ref={areaRef}
      data-testid="ClassicCardArea"
      sx={{ position: 'relative', height: '100%', width: '100%' }}
    >
      <ClassicSwipe>
        <ClassicCanvas />
      </ClassicSwipe>
      <ClassicStepCounter cardRect={cardRect} />
      <ClassicMapButton cardRect={cardRect} areaWidth={size.width} />
      <ClassicBlockControls areaRef={areaRef} />
      <ClassicMap />
    </Box>
  )
}

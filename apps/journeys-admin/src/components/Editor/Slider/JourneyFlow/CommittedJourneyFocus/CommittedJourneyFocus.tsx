import { useNodes, useNodesInitialized, useReactFlow } from '@xyflow/react'
import { useEffect, useRef } from 'react'

import type { GetStepBlocksWithPosition } from '../../../../../../__generated__/GetStepBlocksWithPosition'
import type { JourneyUpdateNotice } from '../../../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'

export function CommittedJourneyFocus({
  update,
  positions
}: {
  update?: JourneyUpdateNotice
  positions?: GetStepBlocksWithPosition['blocks']
}): null {
  const nodes = useNodes()
  const initialized = useNodesInitialized()
  const flow = useReactFlow()
  const centered = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (
      !initialized ||
      !update?.focusStepId ||
      centered.current === update.revision
    )
      return
    const position = positions?.find(
      (block) =>
        block.__typename === 'StepBlock' && block.id === update.focusStepId
    )
    const node = nodes.find(({ id }) => id === update.focusStepId)
    if (
      !node ||
      !position ||
      position.__typename !== 'StepBlock' ||
      node.position.x !== position.x ||
      node.position.y !== position.y
    )
      return
    if (node.measured?.width == null || node.measured?.height == null) return
    centered.current = update.revision
    void flow.setCenter(
      node.position.x + node.measured.width / 2,
      node.position.y + node.measured.height / 2,
      { zoom: flow.getZoom() }
    )
  }, [initialized, update, positions, nodes, flow])
  return null
}

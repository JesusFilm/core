import { render } from '@testing-library/react'
import { useNodes, useNodesInitialized, useReactFlow } from '@xyflow/react'

import { CommittedJourneyFocus } from './CommittedJourneyFocus'

vi.mock('@xyflow/react', () => ({
  useNodes: vi.fn(),
  useNodesInitialized: vi.fn(),
  useReactFlow: vi.fn()
}))

describe('committed Card centering', () => {
  const setCenter = vi.fn()
  const update = {
    revision: '4',
    currentRevision: '4',
    focusStepId: 'step',
    agentActive: false
  }
  const positions = [
    { __typename: 'StepBlock' as const, id: 'step', x: 400, y: 200 }
  ]

  beforeEach(() => {
    setCenter.mockClear()
    vi.mocked(useNodesInitialized).mockReturnValue(true)
    vi.mocked(useNodes).mockReturnValue([
      {
        id: 'step',
        position: { x: 400, y: 200 },
        measured: { width: 216, height: 152 },
        data: {}
      }
    ])
    vi.mocked(useReactFlow).mockReturnValue({
      setCenter,
      getZoom: () => 0.8
    } as unknown as ReturnType<typeof useReactFlow>)
  })

  it('centers on the updated node at the current zoom once per revision', () => {
    const { rerender } = render(
      <CommittedJourneyFocus update={update} positions={positions} />
    )
    expect(setCenter).toHaveBeenCalledWith(508, 276, { zoom: 0.8 })
    rerender(
      <CommittedJourneyFocus update={{ ...update }} positions={positions} />
    )
    expect(setCenter).toHaveBeenCalledOnce()
  })

  it('waits for updated positions and measured nodes', () => {
    vi.mocked(useNodes).mockReturnValue([
      { id: 'step', position: { x: 0, y: 0 }, data: {} }
    ])
    const { rerender } = render(
      <CommittedJourneyFocus update={update} positions={positions} />
    )
    expect(setCenter).not.toHaveBeenCalled()
    vi.mocked(useNodes).mockReturnValue([
      {
        id: 'step',
        position: { x: 400, y: 200 },
        measured: { width: 216, height: 152 },
        data: {}
      }
    ])
    rerender(<CommittedJourneyFocus update={update} positions={positions} />)
    expect(setCenter).toHaveBeenCalledWith(508, 276, { zoom: 0.8 })
  })

  it.each([null, 'missing'])(
    'leaves the viewport alone for an absent focus target: %s',
    (focusStepId) => {
      render(
        <CommittedJourneyFocus
          update={{ ...update, focusStepId }}
          positions={positions}
        />
      )
      expect(setCenter).not.toHaveBeenCalled()
    }
  )
})

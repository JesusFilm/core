import type { useMutation } from '@apollo/client/react'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import Box from '@mui/material/Box'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRouter } from 'next/compat/router'
import { NextRouter } from 'next/router'
import { SnackbarProvider } from 'notistack'
import { type MockedFunction } from 'vitest'

import { TreeBlock } from '@core/journeys/ui/block'
import { ActiveSlide, EditorProvider } from '@core/journeys/ui/EditorProvider'
import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { JourneyFields as Journey } from '@core/journeys/ui/JourneyProvider/__generated__/JourneyFields'
import {
  blocks,
  blocksWithStepBlockPosition,
  defaultJourney as coreDefaultJourney,
  edges,
  nodes
} from '@core/journeys/ui/TemplateView/data'
import { transformer } from '@core/journeys/ui/transformer'
import { getJourneyAnalytics } from '@core/journeys/ui/useJourneyAnalyticsQuery/useJourneyAnalyticsQuery.mock'
import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import {
  GetStepBlocksWithPosition,
  GetStepBlocksWithPositionVariables
} from '../../../../../__generated__/GetStepBlocksWithPosition'
import { JourneySettingsUpdate } from '../../../../../__generated__/JourneySettingsUpdate'
import { StepBlockPositionUpdate } from '../../../../../__generated__/StepBlockPositionUpdate'
import { StepFields as StepBlock } from '../../../../../__generated__/StepFields'
import createMatchMedia from '../../../../../test/createMatchMedia'
import { mockReactFlow } from '../../../../../test/mockReactFlow'
import { useJourneyUpdateMutation } from '../../../../libs/useJourneyUpdateMutation'
import { useStepBlockPositionUpdateMutation } from '../../../../libs/useStepBlockPositionUpdateMutation'
import { MuxVideoUploadProvider } from '../../../MuxVideoUploadProvider'
import { ThemeProvider } from '../../../ThemeProvider'
import { AgentActivityContext } from '../../AgentActivityContext'
import { EditorLayoutProvider } from '../../EditorLayoutContext'
import { CommandRedoItem } from '../../Toolbar/Items/CommandRedoItem'
import { CommandUndoItem } from '../../Toolbar/Items/CommandUndoItem'

import { GET_STEP_BLOCKS_WITH_POSITION } from './JourneyFlow'
import { transformSteps } from './libs/transformSteps'
import {
  DEFAULT_SOCIAL_NODE_X,
  DEFAULT_SOCIAL_NODE_Y
} from './nodes/SocialPreviewNode/libs/positions'

import { JourneyFlow } from '.'

const defaultJourney = {
  ...coreDefaultJourney,
  socialNodeX: DEFAULT_SOCIAL_NODE_X,
  socialNodeY: DEFAULT_SOCIAL_NODE_Y
}

vi.mock('next/compat/router', () => ({
  __esModule: true,
  useRouter: vi.fn()
}))

const mockedUseRouter = useRouter as MockedFunction<typeof useRouter>

vi.mock('../../../../libs/useStepBlockPositionUpdateMutation', () => {
  return {
    useStepBlockPositionUpdateMutation: vi.fn().mockReturnValue([vi.fn(), null])
  }
})

const mockUseStepBlockPositionUpdateMutation =
  useStepBlockPositionUpdateMutation as MockedFunction<
    typeof useStepBlockPositionUpdateMutation
  >

vi.mock('../../../../libs/useJourneyUpdateMutation', () => {
  return {
    useJourneyUpdateMutation: vi.fn().mockReturnValue([vi.fn(), null])
  }
})

const mockUseJourneyUpdateMutation = useJourneyUpdateMutation as MockedFunction<
  typeof useJourneyUpdateMutation
>

vi.mock('./libs/transformSteps', () => {
  return {
    transformSteps: vi.fn()
  }
})

const mockTransformSteps = transformSteps as MockedFunction<
  typeof transformSteps
>

describe('JourneyFlow', () => {
  beforeEach(() => {
    mockReactFlow()
    window.matchMedia = createMatchMedia(1200)

    mockedUseRouter.mockReturnValue({
      query: { journeyId: defaultJourney.id }
    } as unknown as NextRouter)
  })

  const mockGetStepBlocksWithPosition: MockLink.MockedResponse<
    GetStepBlocksWithPosition,
    GetStepBlocksWithPositionVariables
  > = {
    request: {
      query: GET_STEP_BLOCKS_WITH_POSITION,
      variables: {
        journeyIds: [defaultJourney.id]
      }
    },
    result: {
      data: {
        blocks: blocksWithStepBlockPosition
      }
    }
  }

  const steps = transformer(blocks) as Array<TreeBlock<StepBlock>>
  mockTransformSteps.mockReturnValue({ nodes, edges })

  describe('agent activity controls', () => {
    function renderActiveMap(width: number) {
      window.matchMedia = createMatchMedia(width)
      return render(
        <MockedProvider
          mocks={[
            mockGetStepBlocksWithPosition,
            {
              ...getJourneyAnalytics,
              request: {
                query: getJourneyAnalytics.request.query,
                variables: () => true
              },
              maxUsageCount: Infinity
            }
          ]}
        >
          <SnackbarProvider>
            <ThemeProvider>
              <FlagsProvider flags={{ editorAnalytics: true }}>
                <JourneyProvider
                  value={{
                    journey: { ...defaultJourney, template: false, team: null }
                  }}
                >
                  <AgentActivityContext.Provider value>
                    <EditorProvider
                      initialState={{
                        steps,
                        activeSlide: ActiveSlide.JourneyFlow
                      }}
                    >
                      {({ dispatch }) => (
                        <>
                          <Box
                            component="button"
                            onClick={() =>
                              dispatch({
                                type: 'SetActiveSlideAction',
                                activeSlide: ActiveSlide.Content
                              })
                            }
                          >
                            Open card
                          </Box>
                          <Box
                            component="button"
                            onClick={() =>
                              dispatch({
                                type: 'SetActiveSlideAction',
                                activeSlide: ActiveSlide.Drawer
                              })
                            }
                          >
                            Open settings
                          </Box>
                          <Box
                            component="button"
                            onClick={() =>
                              dispatch({
                                type: 'SetActiveSlideAction',
                                activeSlide: ActiveSlide.JourneyFlow
                              })
                            }
                          >
                            Return to map
                          </Box>
                          <MuxVideoUploadProvider>
                            <JourneyFlow />
                          </MuxVideoUploadProvider>
                        </>
                      )}
                    </EditorProvider>
                  </AgentActivityContext.Provider>
                </JourneyProvider>
              </FlagsProvider>
            </ThemeProvider>
          </SnackbarProvider>
        </MockedProvider>
      )
    }

    it.each([1200, 390])(
      'places one live indicator in the map controls at %ipx',
      async (width) => {
        renderActiveMap(width)
        const controls = screen.getByTestId('JourneyFlowTopControls')
        const status = screen.getByRole('status')
        expect(screen.getAllByText('AI agent active')).toHaveLength(1)
        expect(controls).toContainElement(status)
        expect(status).toHaveAttribute('aria-live', 'polite')
        expect(status).toHaveStyle({
          color: '#075985',
          backgroundColor: '#E0F2FE',
          border: '1px solid #0284C7',
          gridArea: 'activity'
        })
        expect(controls).toHaveStyle({
          gridTemplateAreas:
            width >= 900
              ? '"analytics activity add"'
              : '"activity activity" "analytics add"',
          pointerEvents: 'none'
        })
        const addStep = screen.getByRole('button', { name: 'Add Step' })
        if (width < 900) {
          expect(addStep).toHaveAttribute('aria-label', 'Add Step')
          expect(addStep).not.toHaveTextContent('Add Step')
        } else {
          expect(addStep).toHaveTextContent('Add Step')
        }
        await waitFor(() => expect(addStep).not.toBeDisabled())

        fireEvent.click(
          screen.getByRole('switch', { name: 'Analytics Overlay' })
        )
        expect(
          screen.queryByRole('button', { name: 'Add Step' })
        ).not.toBeInTheDocument()
        expect(screen.getByRole('status')).toBeInTheDocument()
        const preset = screen.getByRole('combobox', {
          name: 'Date range preset'
        })
        expect(preset).toHaveTextContent('All time')
        fireEvent.mouseDown(preset)
        fireEvent.click(screen.getByRole('option', { name: 'Custom Range' }))
        expect(
          screen.getAllByRole('group', { name: 'From' })[0]
        ).toBeInTheDocument()
        expect(
          screen.getAllByRole('group', { name: 'To' })[0]
        ).toBeInTheDocument()
        expect(screen.getAllByRole('status')).toHaveLength(1)

        fireEvent.click(
          screen.getByRole('switch', { name: 'Analytics Overlay' })
        )
        expect(
          screen.queryByRole('combobox', { name: 'Date range preset' })
        ).not.toBeInTheDocument()
        expect(
          screen.getByRole('button', { name: 'Add Step' })
        ).toBeInTheDocument()
      }
    )

    it.each(['hover', 'focus'] as const)(
      'explains active work on %s while editing stays available',
      async (trigger) => {
        renderActiveMap(1200)
        const chip = screen.getByRole('status')
        if (trigger === 'hover') fireEvent.mouseOver(chip)
        else {
          expect(chip).toHaveAttribute('tabindex', '0')
          fireEvent.keyDown(document, { key: 'Tab' })
          act(() => chip.focus())
        }
        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          'An AI agent is making changes to this journey. Try to avoid editing it at the same time.'
        )
        expect(screen.getByRole('button', { name: 'Add Step' })).toBeEnabled()
      }
    )

    it.each(['Open card', 'Open settings'])(
      'restores the indicator when returning from %s on mobile',
      (destination) => {
        renderActiveMap(390)
        fireEvent.click(screen.getByRole('button', { name: destination }))
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Return to map' }))
        expect(screen.getByRole('status')).toHaveTextContent('AI agent active')
      }
    )
  })

  it('should render graph', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    const nonTemplateJourney: Journey = {
      ...defaultJourney,
      team: {
        ...defaultJourney.team,
        __typename: 'Team' as const,
        id: 'other-team-id',
        title: defaultJourney.team?.title ?? 'Other Team',
        publicTitle: defaultJourney.team?.publicTitle ?? null
      },
      template: false
    }

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <FlagsProvider flags={{ editorAnalytics: true }}>
            <JourneyProvider value={{ journey: nonTemplateJourney }}>
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <Box sx={{ width: '100vw', height: '100vh' }}>
                    <JourneyFlow />
                  </Box>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </FlagsProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(screen.getByTestId('JourneyFlow')).toBeInTheDocument()
    expect(screen.getByTestId('SocialPreviewNode')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Step' })).not.toBeDisabled()
    await waitFor(() =>
      expect(screen.getAllByTestId('StepBlockNodeCard')).toHaveLength(7)
    )
    expect(
      screen.getByRole('switch', { name: 'Analytics Overlay' })
    ).toBeInTheDocument()
  })

  it('should keep flow controls visible in the layered layout when the drawer is open', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <FlagsProvider flags={{}}>
            <JourneyProvider value={{ journey: defaultJourney }}>
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.Drawer }}
              >
                <MuxVideoUploadProvider>
                  <EditorLayoutProvider value="layered">
                    <Box sx={{ width: '100vw', height: '100vh' }}>
                      <JourneyFlow />
                    </Box>
                  </EditorLayoutProvider>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </FlagsProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(screen.getByRole('button', { name: 'Add Step' })).toBeInTheDocument()
  })

  it('should update step positions if any step does not have a position', async () => {
    const blocks = blocksWithStepBlockPosition.map((block) => ({
      ...block,
      x: null,
      y: null
    }))
    const result = vi.fn().mockReturnValue({ data: { blocks } })
    const mockUpdate = vi.fn()
    const mockResult =
      vi.fn() as unknown as useMutation.Result<StepBlockPositionUpdate>
    mockUseStepBlockPositionUpdateMutation.mockReturnValue([
      mockUpdate,
      mockResult
    ])

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: {
                ...defaultJourney
              }
            }}
          >
            <EditorProvider
              initialState={{
                steps,
                activeSlide: ActiveSlide.JourneyFlow
              }}
            >
              <MuxVideoUploadProvider>
                <Box sx={{ width: '100vw', height: '100vh' }}>
                  <CommandUndoItem variant="button" />
                  <JourneyFlow />
                </Box>
              </MuxVideoUploadProvider>
            </EditorProvider>
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(mockUpdate).toHaveBeenCalledWith({
      optimisticResponse: {
        stepBlockPositionUpdate: [
          { __typename: 'StepBlock', id: 'step0.id', x: 0, y: -8 },
          { __typename: 'StepBlock', id: 'step1.id', x: 600, y: -8 },
          { __typename: 'StepBlock', id: 'step2.id', x: 1200, y: -8 },
          { __typename: 'StepBlock', id: 'step3.id', x: 1800, y: -8 },
          { __typename: 'StepBlock', id: 'step4.id', x: 2400, y: -8 },
          { __typename: 'StepBlock', id: 'step5.id', x: 2500, y: 152 },
          { __typename: 'StepBlock', id: 'step6.id', x: 3600, y: -8 }
        ]
      },
      variables: {
        input: [
          { id: 'step0.id', x: 0, y: -8 },
          { id: 'step1.id', x: 600, y: -8 },
          { id: 'step2.id', x: 1200, y: -8 },
          { id: 'step3.id', x: 1800, y: -8 },
          { id: 'step4.id', x: 2400, y: -8 },
          { id: 'step5.id', x: 2500, y: 152 },
          { id: 'step6.id', x: 3600, y: -8 }
        ]
      }
    })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it.each([
    {
      x: null,
      y: null,
      expectedX: 1200,
      expectedY: 287,
      socialX: 99,
      socialY: 101
    },
    { x: 0, y: null, expectedX: 0, expectedY: 214, socialX: 99, socialY: 101 },
    { x: null, y: 0, expectedX: 2057, expectedY: 0, socialX: 99, socialY: 101 },
    {
      x: null,
      y: null,
      expectedX: 1200,
      expectedY: 287,
      socialX: 0,
      socialY: null
    },
    {
      x: null,
      y: null,
      expectedX: 1200,
      expectedY: 287,
      socialX: null,
      socialY: 0
    },
    {
      x: null,
      y: null,
      expectedX: 1200,
      expectedY: 287,
      socialX: null,
      socialY: null
    }
  ])(
    'initializes only missing coordinates while preserving an MCP append: %j',
    async ({ x, y, expectedX, expectedY, socialX, socialY }) => {
      const positionedBlocks = blocksWithStepBlockPosition.map(
        (block, index) => {
          if (index === 0) return { ...block, x: 1000, y: 100 }
          if (index === 1) return { ...block, x: 1257, y: 100 }
          if (index === 2) return { ...block, x, y }
          if (index === 3) return { ...block, x: 0, y: 0 }
          return block
        }
      )
      const mockUpdate = vi.fn()
      mockUseStepBlockPositionUpdateMutation.mockReturnValue([
        mockUpdate,
        vi.fn() as unknown as useMutation.Result<StepBlockPositionUpdate>
      ])
      const mockJourneyUpdate = vi.fn()
      mockUseJourneyUpdateMutation.mockReturnValue([
        mockJourneyUpdate,
        vi.fn() as unknown as useMutation.Result<JourneySettingsUpdate>
      ])

      render(
        <MockedProvider
          mocks={[
            {
              ...mockGetStepBlocksWithPosition,
              result: { data: { blocks: positionedBlocks } }
            }
          ]}
        >
          <SnackbarProvider>
            <JourneyProvider
              value={{
                journey: {
                  ...defaultJourney,
                  socialNodeX: socialX,
                  socialNodeY: socialY
                }
              }}
            >
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <CommandUndoItem variant="button" />
                  <JourneyFlow />
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      )

      await waitFor(() => expect(mockUpdate).toHaveBeenCalled())
      for (const [options] of mockUpdate.mock.calls) {
        expect(options.variables.input).toEqual([
          { id: 'step2.id', x: expectedX, y: expectedY }
        ])
        expect(options.optimisticResponse.stepBlockPositionUpdate).toEqual([
          {
            __typename: 'StepBlock',
            id: 'step2.id',
            x: expectedX,
            y: expectedY
          }
        ])
      }
      if (socialX == null || socialY == null) {
        expect(mockJourneyUpdate).toHaveBeenCalledWith(
          expect.objectContaining({
            variables: {
              id: defaultJourney.id,
              input: {
                socialNodeX: socialX ?? DEFAULT_SOCIAL_NODE_X,
                socialNodeY: socialY ?? DEFAULT_SOCIAL_NODE_Y
              }
            }
          })
        )
      } else {
        expect(mockJourneyUpdate).not.toHaveBeenCalled()
      }
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    }
  )

  it.each([
    { x: null, y: null, expectedX: 800, expectedY: 152 },
    { x: 800, y: null, expectedX: 800, expectedY: 152 },
    { x: null, y: -8, expectedX: 1057, expectedY: -8 }
  ])(
    'avoids a saved MCP append when initializing a sibling: %j',
    async ({ x, y, expectedX, expectedY }) => {
      const mixedSteps = steps.slice(0, 3).map((step, index) => ({
        ...step,
        children: [],
        nextBlockId: index === 0 ? 'step2.id' : null
      }))
      const positionedBlocks = [
        { __typename: 'StepBlock', id: 'step0.id', x: 543, y: -8 },
        { __typename: 'StepBlock', id: 'step1.id', x, y },
        { __typename: 'StepBlock', id: 'step2.id', x: 800, y: -8 }
      ]
      const mockUpdate = vi.fn()
      mockUseStepBlockPositionUpdateMutation.mockReturnValue([
        mockUpdate,
        vi.fn() as unknown as useMutation.Result<StepBlockPositionUpdate>
      ])

      render(
        <MockedProvider
          mocks={[
            {
              ...mockGetStepBlocksWithPosition,
              result: { data: { blocks: positionedBlocks } }
            }
          ]}
        >
          <SnackbarProvider>
            <JourneyProvider value={{ journey: defaultJourney }}>
              <EditorProvider
                initialState={{
                  steps: mixedSteps,
                  activeSlide: ActiveSlide.JourneyFlow
                }}
              >
                <MuxVideoUploadProvider>
                  <JourneyFlow />
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      )

      await waitFor(() => expect(mockUpdate).toHaveBeenCalled())
      for (const [options] of mockUpdate.mock.calls) {
        expect(options.variables.input).toEqual([
          { id: 'step1.id', x: expectedX, y: expectedY }
        ])
        expect(options.optimisticResponse.stepBlockPositionUpdate).toEqual([
          {
            __typename: 'StepBlock',
            id: 'step1.id',
            x: expectedX,
            y: expectedY
          }
        ])
      }
    }
  )

  it('saves, undoes and redoes graph positions while an agent is active', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)
    const mockUpdate = vi.fn()
    const mockResult =
      vi.fn() as unknown as useMutation.Result<StepBlockPositionUpdate>
    mockUseStepBlockPositionUpdateMutation.mockReturnValue([
      mockUpdate,
      mockResult
    ])

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: {
                ...defaultJourney
              }
            }}
          >
            <EditorProvider
              initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
            >
              <MuxVideoUploadProvider>
                <Box sx={{ width: '100vw', height: '100vh' }}>
                  <CommandUndoItem variant="button" />
                  <CommandRedoItem variant="button" />
                  <AgentActivityContext.Provider value>
                    <JourneyFlow />
                  </AgentActivityContext.Provider>
                </Box>
              </MuxVideoUploadProvider>
            </EditorProvider>
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    const mockUpdateExecute = {
      context: { adminActionId: expect.any(String) },
      optimisticResponse: {
        stepBlockPositionUpdate: [
          { __typename: 'StepBlock', id: 'step0.id', x: 0, y: -8 },
          { __typename: 'StepBlock', id: 'step1.id', x: 600, y: -8 },
          { __typename: 'StepBlock', id: 'step2.id', x: 1200, y: -8 },
          { __typename: 'StepBlock', id: 'step3.id', x: 1800, y: -8 },
          { __typename: 'StepBlock', id: 'step4.id', x: 2400, y: -8 },
          { __typename: 'StepBlock', id: 'step5.id', x: 2500, y: -8 },
          { __typename: 'StepBlock', id: 'step6.id', x: 3600, y: -8 }
        ]
      },
      variables: {
        input: [
          { id: 'step0.id', x: 0, y: -8 },
          { id: 'step1.id', x: 600, y: -8 },
          { id: 'step2.id', x: 1200, y: -8 },
          { id: 'step3.id', x: 1800, y: -8 },
          { id: 'step4.id', x: 2400, y: -8 },
          { id: 'step5.id', x: 2500, y: -8 },
          { id: 'step6.id', x: 3600, y: -8 }
        ]
      }
    }

    const mockUpdateUndo = {
      context: { adminActionId: expect.any(String), adminActionKind: 'undo' },
      optimisticResponse: {
        stepBlockPositionUpdate: [
          { __typename: 'StepBlock', id: 'step0.id', x: 0, y: 1 },
          { __typename: 'StepBlock', id: 'step1.id', x: 300, y: 1 },
          { __typename: 'StepBlock', id: 'step2.id', x: 600, y: 1 },
          { __typename: 'StepBlock', id: 'step3.id', x: 900, y: 1 },
          { __typename: 'StepBlock', id: 'step4.id', x: 1200, y: 1 },
          { __typename: 'StepBlock', id: 'step5.id', x: 1500, y: 1 },
          { __typename: 'StepBlock', id: 'step6.id', x: 1800, y: 1 }
        ]
      },
      variables: {
        input: [
          { id: 'step0.id', x: 0, y: 1 },
          { id: 'step1.id', x: 300, y: 1 },
          { id: 'step2.id', x: 600, y: 1 },
          { id: 'step3.id', x: 900, y: 1 },
          { id: 'step4.id', x: 1200, y: 1 },
          { id: 'step5.id', x: 1500, y: 1 },
          { id: 'step6.id', x: 1800, y: 1 }
        ]
      }
    }

    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(screen.getByRole('status')).toHaveTextContent('AI agent active')
    fireEvent.click(screen.getByTestId('ArrowRefresh6Icon'))
    expect(mockUpdate).toHaveBeenCalledWith(mockUpdateExecute)
    mockUpdate.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(mockUpdate).toHaveBeenCalledWith(mockUpdateUndo)
    mockUpdate.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(mockUpdate).toHaveBeenCalledWith({
      ...mockUpdateExecute,
      context: { adminActionId: expect.any(String), adminActionKind: 'redo' }
    })
  })

  it.each([
    { initialSocialNodeX: 100, initialSocialNodeY: 200 },
    { initialSocialNodeX: null, initialSocialNodeY: null },
    { initialSocialNodeX: 100, initialSocialNodeY: null },
    { initialSocialNodeX: null, initialSocialNodeY: 200 }
  ])(
    'should update social preview node position during reset/undo/redo from %j',
    async ({ initialSocialNodeX, initialSocialNodeY }) => {
      const result = vi
        .fn()
        .mockReturnValue(mockGetStepBlocksWithPosition.result)

      const mockStepUpdate = vi.fn()
      mockUseStepBlockPositionUpdateMutation.mockReturnValue([
        mockStepUpdate,
        vi.fn() as unknown as useMutation.Result<StepBlockPositionUpdate>
      ])
      const actionIds: string[] = []
      function expectSharedAction(kind?: 'undo' | 'redo'): void {
        const id =
          mockJourneyUpdate.mock.calls.at(-1)?.[0].context.adminActionId
        expect(
          mockStepUpdate.mock.calls.at(-1)?.[0].context.adminActionId
        ).toBe(id)
        expect(
          mockJourneyUpdate.mock.calls.at(-1)?.[0].context.adminActionKind
        ).toBe(kind)
        expect(
          mockStepUpdate.mock.calls.at(-1)?.[0].context.adminActionKind
        ).toBe(kind)
        actionIds.push(id)
      }
      // Mock for journey update
      const mockJourneyUpdate = vi.fn()
      const mockJourneyResult =
        vi.fn() as unknown as useMutation.Result<JourneySettingsUpdate>
      mockUseJourneyUpdateMutation.mockReturnValue([
        mockJourneyUpdate,
        mockJourneyResult
      ])

      render(
        <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
          <SnackbarProvider>
            <JourneyProvider
              value={{
                journey: {
                  ...defaultJourney,
                  socialNodeX: initialSocialNodeX,
                  socialNodeY: initialSocialNodeY
                }
              }}
            >
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <Box sx={{ width: '100vw', height: '100vh' }}>
                    <CommandUndoItem variant="button" />
                    <CommandRedoItem variant="button" />
                    <JourneyFlow />
                  </Box>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      )

      const mockJourneyUpdateExecute = {
        context: { adminActionId: expect.any(String) },
        variables: {
          id: defaultJourney.id,
          input: {
            socialNodeX: DEFAULT_SOCIAL_NODE_X,
            socialNodeY: DEFAULT_SOCIAL_NODE_Y
          }
        },
        optimisticResponse: {
          journeyUpdate: {
            ...defaultJourney,
            socialNodeX: DEFAULT_SOCIAL_NODE_X,
            socialNodeY: DEFAULT_SOCIAL_NODE_Y
          }
        }
      }

      const mockJourneyUpdateUndo = {
        context: { adminActionId: expect.any(String), adminActionKind: 'undo' },
        variables: {
          id: defaultJourney.id,
          input: {
            socialNodeX: initialSocialNodeX ?? DEFAULT_SOCIAL_NODE_X,
            socialNodeY: initialSocialNodeY ?? DEFAULT_SOCIAL_NODE_Y
          }
        },
        optimisticResponse: {
          journeyUpdate: {
            ...defaultJourney,
            socialNodeX: initialSocialNodeX ?? DEFAULT_SOCIAL_NODE_X,
            socialNodeY: initialSocialNodeY ?? DEFAULT_SOCIAL_NODE_Y
          }
        }
      }

      await waitFor(() => expect(result).toHaveBeenCalled())

      fireEvent.click(screen.getByTestId('ArrowRefresh6Icon'))
      expect(mockJourneyUpdate).toHaveBeenCalledWith(mockJourneyUpdateExecute)
      expectSharedAction()
      mockJourneyUpdate.mockClear()

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      expect(mockJourneyUpdate).toHaveBeenCalledWith(mockJourneyUpdateUndo)
      expectSharedAction('undo')
      mockJourneyUpdate.mockClear()

      fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
      expect(mockJourneyUpdate).toHaveBeenCalledWith({
        ...mockJourneyUpdateExecute,
        context: { adminActionId: expect.any(String), adminActionKind: 'redo' }
      })
      expectSharedAction('redo')
      expect(new Set(actionIds).size).toBe(3)
    }
  )

  it('should hide new step button if in analytics mode', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <JourneyProvider value={{ journey: defaultJourney }}>
            <EditorProvider
              initialState={{
                steps,
                activeSlide: ActiveSlide.JourneyFlow,
                showAnalytics: true
              }}
            >
              <MuxVideoUploadProvider>
                <Box sx={{ width: '100vw', height: '100vh' }}>
                  <JourneyFlow />
                </Box>
              </MuxVideoUploadProvider>
            </EditorProvider>
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(
      screen.queryByRole('button', { name: 'Add Step' })
    ).not.toBeInTheDocument()
  })

  it('should change background color when in analytics mode', () => {
    render(
      <MockedProvider mocks={[mockGetStepBlocksWithPosition]}>
        <SnackbarProvider>
          <JourneyProvider value={{ journey: defaultJourney }}>
            <EditorProvider
              initialState={{
                steps,
                activeSlide: ActiveSlide.JourneyFlow,
                showAnalytics: true
              }}
            >
              <MuxVideoUploadProvider>
                <Box sx={{ width: '100vw', height: '100vh' }}>
                  <JourneyFlow />
                </Box>
              </MuxVideoUploadProvider>
            </EditorProvider>
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    expect(screen.getByTestId('rf__background')).toHaveStyle({
      'background-color': 'rgb(222, 232, 239)'
    })
  })

  it('should hide analytics panel for local templates', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    const localTemplateJourney = {
      ...defaultJourney,
      team: {
        __typename: 'Team' as const,
        id: 'my-team-id',
        title: 'My Team',
        publicTitle: null
      },
      template: true
    }

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <FlagsProvider flags={{ editorAnalytics: true }}>
            <JourneyProvider value={{ journey: localTemplateJourney }}>
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <Box sx={{ width: '100vw', height: '100vh' }}>
                    <JourneyFlow />
                  </Box>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </FlagsProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(
      screen.queryByRole('checkbox', { name: 'Analytics Overlay' })
    ).not.toBeInTheDocument()
  })

  it('should not show analytics panel for global templates', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    const jfpTeamTemplateJourney = {
      ...defaultJourney,
      team: {
        __typename: 'Team' as const,
        id: 'jfp-team',
        title: 'JFP Team',
        publicTitle: null
      },
      template: true
    }

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <FlagsProvider flags={{ editorAnalytics: true }}>
            <JourneyProvider value={{ journey: jfpTeamTemplateJourney }}>
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <Box sx={{ width: '100vw', height: '100vh' }}>
                    <JourneyFlow />
                  </Box>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </FlagsProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(
      screen.queryByRole('checkbox', { name: 'Analytics Overlay' })
    ).not.toBeInTheDocument()
  })

  it('should show analytics panel for journeys', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    const jfpTeamTemplateJourney = {
      ...defaultJourney,
      team: {
        __typename: 'Team' as const,
        id: 'my-team',
        title: 'My Team',
        publicTitle: null
      },
      template: false
    }

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <FlagsProvider flags={{ editorAnalytics: true }}>
            <JourneyProvider value={{ journey: jfpTeamTemplateJourney }}>
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <Box sx={{ width: '100vw', height: '100vh' }}>
                    <JourneyFlow />
                  </Box>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </FlagsProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(
      screen.getByRole('switch', { name: 'Analytics Overlay' })
    ).toBeInTheDocument()
  })

  it('should hide analytics panel when editorAnalytics feature flag is false', async () => {
    const result = vi.fn().mockReturnValue(mockGetStepBlocksWithPosition.result)

    render(
      <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
        <SnackbarProvider>
          <FlagsProvider flags={{ editorAnalytics: false }}>
            <JourneyProvider value={{ journey: defaultJourney }}>
              <EditorProvider
                initialState={{ steps, activeSlide: ActiveSlide.JourneyFlow }}
              >
                <MuxVideoUploadProvider>
                  <Box sx={{ width: '100vw', height: '100vh' }}>
                    <JourneyFlow />
                  </Box>
                </MuxVideoUploadProvider>
              </EditorProvider>
            </JourneyProvider>
          </FlagsProvider>
        </SnackbarProvider>
      </MockedProvider>
    )

    await waitFor(() => expect(result).toHaveBeenCalled())

    expect(
      screen.queryByRole('checkbox', { name: 'Analytics Overlay' })
    ).not.toBeInTheDocument()
  })

  describe('template info helper (NES-1642)', () => {
    const localTemplateJourney = {
      ...defaultJourney,
      team: {
        __typename: 'Team' as const,
        id: 'my-team-id',
        title: 'My Team',
        publicTitle: null
      },
      template: true
    }

    const globalTemplateJourney = {
      ...defaultJourney,
      team: {
        __typename: 'Team' as const,
        id: 'jfp-team',
        title: 'JFP Team',
        publicTitle: null
      },
      template: true
    }

    const nonTemplateJourney = {
      ...defaultJourney,
      team: {
        __typename: 'Team' as const,
        id: 'my-team-id',
        title: 'My Team',
        publicTitle: null
      },
      template: false
    }

    function renderWithFlags(
      journey: Journey,
      flags: { teamTemplateCollection?: boolean; editorAnalytics?: boolean }
    ) {
      const result = vi
        .fn()
        .mockReturnValue(mockGetStepBlocksWithPosition.result)

      render(
        <MockedProvider mocks={[{ ...mockGetStepBlocksWithPosition, result }]}>
          <SnackbarProvider>
            <FlagsProvider flags={flags}>
              <JourneyProvider value={{ journey }}>
                <EditorProvider
                  initialState={{
                    steps,
                    activeSlide: ActiveSlide.JourneyFlow
                  }}
                >
                  <MuxVideoUploadProvider>
                    <Box sx={{ width: '100vw', height: '100vh' }}>
                      <JourneyFlow />
                    </Box>
                  </MuxVideoUploadProvider>
                </EditorProvider>
              </JourneyProvider>
            </FlagsProvider>
          </SnackbarProvider>
        </MockedProvider>
      )

      return { result }
    }

    it('renders the helper trigger for local templates when teamTemplateCollection is on', async () => {
      const { result } = renderWithFlags(localTemplateJourney, {
        teamTemplateCollection: true
      })

      await waitFor(() => expect(result).toHaveBeenCalled())

      expect(
        screen.getByTestId('TemplateInfoHelperTrigger')
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('checkbox', { name: 'Analytics Overlay' })
      ).not.toBeInTheDocument()
    })

    it('renders the helper trigger for global templates when teamTemplateCollection is on', async () => {
      const { result } = renderWithFlags(globalTemplateJourney, {
        teamTemplateCollection: true
      })

      await waitFor(() => expect(result).toHaveBeenCalled())

      expect(
        screen.getByTestId('TemplateInfoHelperTrigger')
      ).toBeInTheDocument()
    })

    it('does not render the helper trigger when teamTemplateCollection is off', async () => {
      const { result } = renderWithFlags(localTemplateJourney, {
        teamTemplateCollection: false
      })

      await waitFor(() => expect(result).toHaveBeenCalled())

      expect(
        screen.queryByTestId('TemplateInfoHelperTrigger')
      ).not.toBeInTheDocument()
    })

    it('does not render the helper trigger for non-template journeys', async () => {
      const { result } = renderWithFlags(nonTemplateJourney, {
        teamTemplateCollection: true,
        editorAnalytics: true
      })

      await waitFor(() => expect(result).toHaveBeenCalled())

      expect(
        screen.queryByTestId('TemplateInfoHelperTrigger')
      ).not.toBeInTheDocument()
      // The analytics switch still renders for non-template journeys.
      expect(
        screen.getByRole('switch', { name: 'Analytics Overlay' })
      ).toBeInTheDocument()
    })
  })
})

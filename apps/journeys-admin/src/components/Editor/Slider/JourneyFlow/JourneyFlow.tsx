import { useQuery } from '@apollo/client/react'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import Fade from '@mui/material/Fade'
import Tooltip from '@mui/material/Tooltip'
import { styled, useTheme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import {
  Background,
  type Edge,
  type Node,
  type OnConnect,
  type OnConnectEnd,
  type OnConnectStart,
  type OnConnectStartParams,
  type OnNodeDrag,
  type OnReconnect,
  Panel,
  ReactFlow,
  type ReactFlowInstance,
  type ReactFlowProps,
  SelectionDragHandler,
  reconnectEdge,
  useEdgesState,
  useNodesState
} from '@xyflow/react'
import { useRouter } from 'next/compat/router'
import { useTranslation } from 'next-i18next/pages'
import {
  type MouseEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'

import { useCommand } from '@core/journeys/ui/CommandProvider'
import { ActiveSlide, useEditor } from '@core/journeys/ui/EditorProvider'
import { isActionBlock } from '@core/journeys/ui/isActionBlock'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { searchBlocks } from '@core/journeys/ui/searchBlocks'
import { useFlags } from '@core/shared/ui/FlagsProvider'

import type {
  GetStepBlocksWithPosition,
  GetStepBlocksWithPositionVariables,
  GetStepBlocksWithPosition_blocks_StepBlock
} from '../../../../../__generated__/GetStepBlocksWithPosition'
import { AI_ACCENT_COLOR } from '../../../../libs/aiColor'
import { GET_STEP_BLOCKS_WITH_POSITION } from '../../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'
import { useJourneyUpdateMutation } from '../../../../libs/useJourneyUpdateMutation'
import { useStepBlockPositionUpdateMutation } from '../../../../libs/useStepBlockPositionUpdateMutation'
import { useAgentActivity } from '../../AgentActivityContext'
import { useEditorLayout } from '../../EditorLayoutContext'
import { useJourneyUpdate } from '../../JourneyUpdateContext'

import { AnalyticsOverlaySwitch } from './AnalyticsOverlaySwitch'
import { CommittedJourneyFocus } from './CommittedJourneyFocus'
import { Controls } from './Controls'
import { CustomEdge } from './edges/CustomEdge'
import { ReferrerEdge } from './edges/ReferrerEdge'
import { StartEdge } from './edges/StartEdge'
import { JourneyAnalyticsCard } from './JourneyAnalyticsCard'
import {
  type PositionMap,
  arrangeSteps,
  initializeStepPositions
} from './libs/arrangeSteps'
import { convertToEdgeSource } from './libs/convertToEdgeSource'
import { transformSteps } from './libs/transformSteps'
import { useCreateStepFromAction } from './libs/useCreateStepFromAction'
import { useCreateStepFromSocialPreview } from './libs/useCreateStepFromSocialPreview'
import { useCreateStepFromStep } from './libs/useCreateStepFromStep'
import { useDeleteEdge } from './libs/useDeleteEdge'
import { useDeleteOnKeyPress } from './libs/useDeleteOnKeyPress'
import { useUpdateEdge } from './libs/useUpdateEdge'
import { NewStepButton } from './NewStepButton'
import { ChatNode } from './nodes/ChatNode'
import { LinkNode } from './nodes/LinkNode'
import { PhoneNode } from './nodes/PhoneNode'
import { ReferrerNode } from './nodes/ReferrerNode'
import { SocialPreviewNode } from './nodes/SocialPreviewNode'
import {
  DEFAULT_SOCIAL_NODE_X,
  DEFAULT_SOCIAL_NODE_Y
} from './nodes/SocialPreviewNode/libs/positions'
import { StepBlockNode } from './nodes/StepBlockNode'
import { STEP_NODE_CARD_HEIGHT } from './nodes/StepBlockNode/libs/sizes'
import { TemplateInfoHelper } from './TemplateInfoHelper'
import '@xyflow/react/dist/style.css'
import { useStepAndBlockSelection } from './utils/useStepAndBlockSelection'

// some styles can only be updated through css after render
const additionalEdgeStyles = {
  '.react-flow__edgeupdater.react-flow__edgeupdater-target': { r: 15 }
}

const analyticEdgeStyles = {
  '.react-flow__edge, .react-flow__edge-interaction': {
    'pointer-events': 'none'
  }
}

const AgentActivityChip = styled(Chip)({
  color: AI_ACCENT_COLOR,
  border: '1px solid #0284C7',
  backgroundColor: '#E0F2FE'
})

export { GET_STEP_BLOCKS_WITH_POSITION } from '../../../../libs/useAdminJourneyQuery/useAdminJourneyQuery'

export function JourneyFlow(): ReactElement {
  const agentActive = useAgentActivity()
  const { t } = useTranslation('apps-journeys-admin')
  const committedUpdate = useJourneyUpdate()
  const router = useRouter()
  const { editorAnalytics, teamTemplateCollection } = useFlags()
  const theme = useTheme()
  const mdUp = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const {
    state: { steps, activeSlide, showAnalytics, analytics },
    dispatch
  } = useEditor()
  const { isLayered } = useEditorLayout()
  const { journey } = useJourney()
  const [reactFlowInstance, setReactFlowInstance] =
    useState<ReactFlowInstance | null>(null)
  const connectingParams = useRef<OnConnectStartParams | null>(null)
  const edgeUpdateSuccessful = useRef<boolean | null>(null)
  const [nodes, setNodes, onMainNodesChange] = useNodesState<Node>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [referrerNodes, setReferrerNodes, onReferrerNodesChange] =
    useNodesState<Node>([])
  const [referrerEdges, setReferrerEdges] = useEdgesState<Edge>([])

  const referrerNodeIds = useMemo(
    () => new Set(referrerNodes.map((n) => n.id)),
    [referrerNodes]
  )
  // Route node changes to the correct state handler. This prevents an infinite
  // re-render of referrer nodes. See NES-781 for details.
  const onNodesChange = useCallback<
    NonNullable<ReactFlowProps['onNodesChange']>
  >(
    (changes) => {
      // Step and social preview nodes
      const mainChanges = changes.filter(
        (c) => !('id' in c && referrerNodeIds.has(c.id))
      )
      // Referrer nodes
      const referrerChanges = changes.filter(
        (c) => 'id' in c && referrerNodeIds.has(c.id)
      )
      if (mainChanges.length > 0) onMainNodesChange(mainChanges)
      if (referrerChanges.length > 0) onReferrerNodesChange(referrerChanges)
    },
    [onMainNodesChange, onReferrerNodesChange, referrerNodeIds]
  )
  const dragTimeStampRef = useRef(0)

  const createStepFromStep = useCreateStepFromStep()
  const createStepFromAction = useCreateStepFromAction()
  const createStepFromSocialPreview = useCreateStepFromSocialPreview()
  const updateEdge = useUpdateEdge()
  const deleteEdge = useDeleteEdge()
  const { onSelectionChange } = useDeleteOnKeyPress()
  const [stepBlockPositionUpdate] = useStepBlockPositionUpdateMutation()
  const { add } = useCommand()
  const handleStepSelection = useStepAndBlockSelection()
  const [journeyUpdate] = useJourneyUpdateMutation()

  const { data, loading } = useQuery<
    GetStepBlocksWithPosition,
    GetStepBlocksWithPositionVariables
  >(GET_STEP_BLOCKS_WITH_POSITION, {
    notifyOnNetworkStatusChange: true,
    variables: {
      journeyIds:
        router?.query.journeyId != null
          ? [router.query.journeyId.toString()]
          : undefined
    },
    skip: router?.query.journeyId == null
  })

  const blockPositionUpdate = useCallback(
    (
      input: Array<{ id: string; x: number; y: number }>,
      actionContext?: Record<string, unknown>
    ): void => {
      // check if first element is social preview node
      const socialPreview = input[0]?.id === 'SocialPreview' ? input[0] : null
      // Filter the remaining blocks as step blocks
      const stepBlocks = socialPreview ? input.slice(1) : input

      if (socialPreview) {
        if (journey == null) return
        void journeyUpdate({
          variables: {
            id: journey.id,
            input: {
              socialNodeX: socialPreview.x,
              socialNodeY: socialPreview.y
            }
          },
          optimisticResponse: {
            journeyUpdate: {
              ...journey,
              socialNodeX: socialPreview.x,
              socialNodeY: socialPreview.y
            }
          },
          context: actionContext
        })
      }

      if (stepBlocks.length > 0) {
        void stepBlockPositionUpdate({
          variables: {
            input: stepBlocks
          },
          optimisticResponse: {
            stepBlockPositionUpdate: stepBlocks.map((step) => ({
              ...step,
              __typename: 'StepBlock'
            }))
          },
          context: actionContext
        })
      }
    },
    [stepBlockPositionUpdate, journeyUpdate, journey]
  )

  const allBlockPositionUpdate = useCallback(
    async (onload = false): Promise<void> => {
      if (steps == null || data == null) return

      if (journey == null) return
      const socialPreviewNodeInput = {
        id: 'SocialPreview',
        x: DEFAULT_SOCIAL_NODE_X,
        y: DEFAULT_SOCIAL_NODE_Y
      }
      const stepBlockInputs = Object.entries(arrangeSteps(steps)).map(
        ([id, position]) => ({
          id,
          ...position
        })
      )
      const input = [socialPreviewNodeInput, ...stepBlockInputs]

      if (onload) {
        const missingStepPositions = initializeStepPositions(
          steps,
          data.blocks as GetStepBlocksWithPosition_blocks_StepBlock[]
        )
        const missingSocialPosition =
          journey.socialNodeX == null || journey.socialNodeY == null
            ? [
                {
                  id: 'SocialPreview',
                  x: journey.socialNodeX ?? DEFAULT_SOCIAL_NODE_X,
                  y: journey.socialNodeY ?? DEFAULT_SOCIAL_NODE_Y
                }
              ]
            : []
        // Finish publishing the position query before its optimistic mutations
        // write back to the cache. Reentrant writes can leave useQuery stale.
        await Promise.resolve()
        blockPositionUpdate([...missingSocialPosition, ...missingStepPositions])
      } else {
        add({
          parameters: {
            execute: {
              input
            },
            undo: {
              input: [
                // social preview
                {
                  id: 'SocialPreview',
                  x: journey.socialNodeX ?? DEFAULT_SOCIAL_NODE_X,
                  y: journey.socialNodeY ?? DEFAULT_SOCIAL_NODE_Y
                },
                // step blocks
                ...(
                  data.blocks as GetStepBlocksWithPosition_blocks_StepBlock[]
                ).map((step) => ({
                  id: step.id,
                  x: step.x,
                  y: step.y
                }))
              ]
            }
          },
          execute({ input }, actionContext?: Record<string, unknown>) {
            dispatch({
              type: 'SetEditorFocusAction',
              activeSlide: ActiveSlide.JourneyFlow
            })
            blockPositionUpdate(input, actionContext)
          }
        })
      }
    },
    [data, dispatch, steps, add, blockPositionUpdate, journey]
  )

  useEffect(() => {
    if (
      data?.blocks == null ||
      steps == null ||
      data.blocks.length !== steps.length
    )
      return

    const positions: PositionMap =
      data.blocks.reduce((acc, block) => {
        if (
          block.__typename === 'StepBlock' &&
          block.x != null &&
          block.y != null
        ) {
          acc[block.id] = { x: block.x, y: block.y }
        }
        return acc
      }, {}) ?? {}

    const validSteps = steps.every((step) => {
      return (
        positions[step.id] != null &&
        positions[step.id].x != null &&
        positions[step.id].y != null
      )
    })

    if (!validSteps) {
      void allBlockPositionUpdate(true)
      return
    }

    let filteredSteps = steps

    if (journey?.menuStepBlock != null && journey.website !== true) {
      filteredSteps = steps.filter(
        (step) => step.id !== journey.menuStepBlock?.id
      )
    }

    const { nodes, edges } = transformSteps(
      filteredSteps ?? [],
      positions,
      journey
    )

    let filteredEdges = edges

    if (journey?.website === true) {
      filteredEdges = edges.filter(
        (e) => e.source === 'SocialPreview' || e.sourceHandle != null
      )
    }

    setEdges(filteredEdges)
    setNodes(nodes)
  }, [steps, data, theme, setEdges, setNodes, allBlockPositionUpdate, journey])

  const onConnect = useCallback<OnConnect>(() => {
    // reset the start node on connections
    connectingParams.current = null
  }, [])
  const onConnectStart = useCallback<OnConnectStart>((_, params) => {
    connectingParams.current = params
  }, [])
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event) => {
      if (
        reactFlowInstance == null ||
        connectingParams.current == null ||
        connectingParams.current.nodeId == null ||
        connectingParams.current.handleId == null ||
        connectingParams.current.handleType === 'target' ||
        edgeUpdateSuccessful.current === false
      )
        return

      let eventTarget = event.target
      let xPos = (event as unknown as MouseEvent).clientX
      let yPos = (event as unknown as MouseEvent).clientY

      if (!(event instanceof MouseEvent)) {
        const touchEvent = event.changedTouches[0]

        eventTarget = document.elementFromPoint(
          touchEvent.clientX,
          touchEvent.clientY
        )
        xPos = touchEvent.clientX
        yPos = touchEvent.clientY
      }

      const targetIsPane = (eventTarget as Element)?.classList.contains(
        'react-flow__pane'
      )

      if (targetIsPane) {
        const { x, y } = reactFlowInstance.screenToFlowPosition({
          x: xPos,
          y: yPos
        })

        const edgeSource = convertToEdgeSource({
          source: connectingParams.current.nodeId,
          sourceHandle: connectingParams.current.handleId
        })

        const sourceStep =
          edgeSource.sourceType === 'step' || edgeSource.sourceType === 'action'
            ? steps?.find((step) => step.id === edgeSource.stepId)
            : null

        const sourceBlock =
          edgeSource.sourceType === 'action'
            ? searchBlocks(
                sourceStep != null ? [sourceStep] : [],
                edgeSource.blockId
              )
            : null

        const input = {
          x: Math.trunc(x),
          y: Math.trunc(y) - STEP_NODE_CARD_HEIGHT / 2,
          sourceStep
        }

        switch (edgeSource.sourceType) {
          case 'step':
            createStepFromStep(input)
            break
          case 'socialPreview':
            createStepFromSocialPreview(input)
            break
          case 'action': {
            if (!isActionBlock(sourceBlock)) break
            createStepFromAction({ ...input, sourceBlock })
            break
          }
        }
      }
    },
    [
      reactFlowInstance,
      steps,
      createStepFromStep,
      createStepFromSocialPreview,
      createStepFromAction
    ]
  )

  const isClickOrTouch = (endDragTimeStamp: number): boolean => {
    return endDragTimeStamp - dragTimeStampRef.current < 150
  }

  const isMenuElement = (target: Element): boolean =>
    target.closest('#StepBlockNodeMenuIcon, #edit-step') != null

  const handleNodeClick = useCallback(
    (event: MouseEvent, node: Node) => {
      if (node.type !== 'StepBlock') return

      const target = event.target as HTMLElement
      if (isMenuElement(target)) return

      handleStepSelection(node.id)
    },
    [handleStepSelection]
  )

  const onNodeDragStop: OnNodeDrag = (event, node): void => {
    if (node.type !== 'StepBlock' && node.type !== 'SocialPreview') return

    let prevX
    let prevY

    if (node.type === 'StepBlock') {
      const step = data?.blocks.find(
        (step) => step.__typename === 'StepBlock' && step.id === node.id
      )
      if (step == null || step.__typename !== 'StepBlock') return

      prevX = step.x
      prevY = step.y

      if (isClickOrTouch(event.timeStamp)) return
    } else if (node.type === 'SocialPreview') {
      prevX = journey?.socialNodeX
      prevY = journey?.socialNodeY
      if (isClickOrTouch(event.timeStamp)) return
    }

    const x = Math.trunc(node.position.x)
    const y = Math.trunc(node.position.y)
    add({
      parameters: {
        execute: {
          x,
          y
        },
        undo: {
          x: prevX,
          y: prevY
        },
        redo: {
          x,
          y
        }
      },
      execute({ x, y }, actionContext?: Record<string, unknown>) {
        dispatch({
          type: 'SetEditorFocusAction',
          activeSlide: ActiveSlide.JourneyFlow
        })
        blockPositionUpdate([{ id: node.id, x, y }], actionContext)
      }
    })
  }

  const onSelectionDragStop: SelectionDragHandler = (_event, nodes): void => {
    if (steps == null || data == null) return
    const stepNodes = nodes.filter((node) => node.type === 'StepBlock')

    add({
      parameters: {
        execute: {
          input: stepNodes.map((node) => ({
            id: node.id,
            x: Math.trunc(node.position.x),
            y: Math.trunc(node.position.y)
          }))
        },
        undo: {
          input: (
            data.blocks as GetStepBlocksWithPosition_blocks_StepBlock[]
          ).map((step) => ({
            id: step.id,
            x: step.x,
            y: step.y
          }))
        }
      },
      execute({ input }, actionContext?: Record<string, unknown>) {
        blockPositionUpdate(input, actionContext)
      }
    })
  }

  const onReconnectStart = useCallback<
    NonNullable<ReactFlowProps['onReconnectStart']>
  >(() => {
    edgeUpdateSuccessful.current = false
  }, [])

  const onReconnect = useCallback<OnReconnect>(
    (oldEdge, newConnection) => {
      const { source, sourceHandle, target } = newConnection
      setEdges((prev) => reconnectEdge(oldEdge, newConnection, prev))
      edgeUpdateSuccessful.current = true
      void updateEdge({ source, sourceHandle, target, oldEdge })
    },
    [setEdges, updateEdge]
  )

  const onReconnectEnd = useCallback<
    NonNullable<ReactFlowProps['onReconnectEnd']>
  >(
    (_, edge) => {
      const { source, sourceHandle } = edge
      if (edgeUpdateSuccessful.current === false) {
        setEdges((eds) => eds.filter((e) => e.id !== edge.id))
        void deleteEdge({ source, sourceHandle })
      }
      edgeUpdateSuccessful.current = true
    },
    [deleteEdge, setEdges]
  )

  const nodeTypes = useMemo(
    () => ({
      StepBlock: StepBlockNode,
      SocialPreview: SocialPreviewNode,
      Link: LinkNode,
      Chat: ChatNode,
      Phone: PhoneNode,
      Referrer: ReferrerNode
    }),
    []
  )

  const edgeTypes = useMemo(
    () => ({
      Custom: CustomEdge,
      Start: StartEdge,
      Referrer: ReferrerEdge
    }),
    []
  )

  const hideReferrers =
    <T extends Node | Edge>(hidden: boolean) =>
    (nodeOrEdge: T): T => ({
      ...nodeOrEdge,
      hidden
    })

  useEffect(() => {
    if (analytics?.referrers != null) {
      const { nodes, edges } = analytics.referrers

      setReferrerEdges(edges)
      setReferrerNodes(nodes)
    }
  }, [analytics?.referrers, setReferrerEdges, setReferrerNodes])

  useEffect(() => {
    setReferrerNodes((nds) => nds.map(hideReferrers(showAnalytics === false)))
    setReferrerEdges((eds) => eds.map(hideReferrers(showAnalytics === false)))
  }, [setReferrerEdges, setReferrerNodes, showAnalytics])

  const isTemplate =
    journey?.team?.id === 'jfp-team' || journey?.template === true

  return (
    <Box
      sx={{
        width: '100%',
        height: '100%',
        ...additionalEdgeStyles,
        ...(showAnalytics === true && analyticEdgeStyles)
      }}
      data-testid="JourneyFlow"
    >
      <ReactFlow
        nodes={[...referrerNodes, ...nodes]}
        edges={[...referrerEdges, ...edges]}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onNodeClick={handleNodeClick}
        onNodeDragStart={(event) => {
          dragTimeStampRef.current = event.timeStamp
        }}
        onConnectStart={onConnectStart}
        onNodeDragStop={onNodeDragStop}
        onSelectionDragStop={onSelectionDragStop}
        onReconnect={showAnalytics === true ? undefined : onReconnect}
        onReconnectStart={onReconnectStart}
        onReconnectEnd={onReconnectEnd}
        onSelectionChange={onSelectionChange}
        fitView
        fitViewOptions={{ nodes: [nodes[0]], minZoom: 1, maxZoom: 0.7 }}
        minZoom={0.1}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        proOptions={{ hideAttribution: true }}
        onInit={setReactFlowInstance}
        deleteKeyCode={[]}
        connectionLineStyle={{
          stroke: theme.palette.primary.main,
          strokeWidth: 2
        }}
        elevateEdgesOnSelect
      >
        {(isLayered || activeSlide === ActiveSlide.JourneyFlow) && (
          <>
            <Panel
              position="top-left"
              data-testid="JourneyFlowTopControls"
              style={{
                right: 0,
                display: 'grid',
                gridTemplateColumns: mdUp
                  ? 'minmax(0, 1fr) auto minmax(0, 1fr)'
                  : 'minmax(0, 1fr) auto',
                gridTemplateAreas: mdUp
                  ? '"analytics activity add"'
                  : agentActive
                    ? '"activity activity" "analytics add"'
                    : '"analytics add"',
                gap: 12,
                alignItems: 'start',
                pointerEvents: 'none'
              }}
            >
              {agentActive && (
                <Tooltip
                  title={t(
                    'An AI agent is making changes to this journey. Try to avoid editing it at the same time.'
                  )}
                  describeChild
                >
                  <AgentActivityChip
                    tabIndex={0}
                    role="status"
                    aria-live="polite"
                    size="small"
                    label={t('AI agent active')}
                    sx={{
                      gridArea: 'activity',
                      pointerEvents: 'auto',
                      justifySelf: 'center',
                      mt: mdUp ? 1 : 0,
                      height: 'auto',
                      minHeight: 24,
                      maxWidth: '100%',
                      '& .MuiChip-label': {
                        whiteSpace: 'normal',
                        textAlign: 'center'
                      }
                    }}
                  />
                </Tooltip>
              )}
              {showAnalytics !== true && (
                <Box
                  sx={{
                    gridArea: 'add',
                    justifySelf: 'end',
                    pointerEvents: 'auto'
                  }}
                >
                  <NewStepButton
                    disabled={steps == null || loading}
                    iconOnly={!mdUp}
                  />
                </Box>
              )}
              {journey != null &&
                ((isTemplate && teamTemplateCollection === true) ||
                  (!isTemplate && editorAnalytics === true)) && (
                  <Box
                    sx={{
                      gridArea: 'analytics',
                      minWidth: 0,
                      pointerEvents: 'auto'
                    }}
                  >
                    {isTemplate ? (
                      <TemplateInfoHelper />
                    ) : (
                      <>
                        <AnalyticsOverlaySwitch />
                        <Fade in={showAnalytics} unmountOnExit>
                          <Box>
                            <JourneyAnalyticsCard />
                          </Box>
                        </Fade>
                      </>
                    )}
                  </Box>
                )}
            </Panel>
            <Controls handleReset={allBlockPositionUpdate} />
          </>
        )}
        <CommittedJourneyFocus
          update={committedUpdate}
          positions={data?.blocks}
        />
        <Background
          color="#aaa"
          gap={16}
          style={
            showAnalytics === true
              ? {
                  backgroundColor: '#DEE8EF'
                }
              : {
                  backgroundColor: '#EFEFEF'
                }
          }
        />
      </ReactFlow>
    </Box>
  )
}

import { keyframes } from '@emotion/react'
import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import {
  type MouseEvent,
  type ReactElement,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'

import { BlockRenderer } from '@core/journeys/ui/BlockRenderer'
import { useEditor } from '@core/journeys/ui/EditorProvider'
import { FramePortal } from '@core/journeys/ui/FramePortal'
import { getStepTheme } from '@core/journeys/ui/getStepTheme'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { getJourneyRTL } from '@core/journeys/ui/rtl'
import { StepFooter } from '@core/journeys/ui/StepFooter'
import { StepHeader } from '@core/journeys/ui/StepHeader'
import { VideoWrapper } from '@core/journeys/ui/VideoWrapper'
import { ThemeProvider } from '@core/shared/ui/ThemeProvider'
import { ThemeMode, ThemeName } from '@core/shared/ui/themes'

import { Hotkeys } from '../../Editor/Hotkeys'
import { CardWrapper } from '../../Editor/Slider/Content/Canvas/CardWrapper'
import { DragDropWrapper } from '../../Editor/Slider/Content/Canvas/DragDropWrapper'
import { DragItemWrapper } from '../../Editor/Slider/Content/Canvas/DragItemWrapper'
import { JourneyLocaleProvider } from '../../Editor/Slider/Content/Canvas/JourneyLocaleProvider'
import { SelectableWrapper } from '../../Editor/Slider/Content/Canvas/SelectableWrapper'
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  calculateScaledMargin
} from '../../Editor/Slider/Content/Canvas/utils/calculateDimensions'
import { ClassicInlineEditWrapper } from '../ClassicInlineEditWrapper'
import { useClassicSelection } from '../ClassicSelectionProvider'
import { ClassicSwipeFrameStyle } from '../ClassicSwipe/ClassicSwipeFrameStyle'

import { calculateClassicScale } from './utils/calculateClassicScale'

const fadeIn = keyframes`
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
`

/**
 * The classic editor's card-first screen: the selected step's card, alone, in
 * the bezelled phone frame, scaled to fill the area it is given. Rendering
 * and inline editing reuse the current editor's canvas wrappers, so edits go
 * through today's mutations.
 */
export function ClassicCanvas(): ReactElement {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  // true when the mouseDown of a click landed on the card itself rather than
  // on one of its blocks
  const selectionRef = useRef(false)
  const {
    state: { selectedStep, selectedBlock, showAnalytics },
    dispatch
  } = useEditor()
  const { selection, selectCard, selectNone, startEditing } =
    useClassicSelection()
  const { journey } = useJourney()
  const { rtl, locale } = getJourneyRTL(journey)
  const [scale, setScale] = useState(0)

  useEffect(() => {
    const container = containerRef.current
    if (container == null) return

    function handleResize(): void {
      if (container == null) return
      setScale(
        calculateClassicScale({
          width: container.clientWidth,
          height: container.clientHeight
        })
      )
    }
    handleResize()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', handleResize)
      return () => window.removeEventListener('resize', handleResize)
    }
    const observer = new ResizeObserver(handleResize)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  function handleSelectCard(): void {
    if (showAnalytics === true) return
    const iframeDocument =
      frameRef.current?.contentDocument ??
      frameRef.current?.contentWindow?.document
    const selectedText = iframeDocument?.getSelection()?.toString()

    // keep focus on a text block the user is copying from
    if (selectedText != null && selectedText !== '' && !selectionRef.current)
      return

    // don't steal focus from an empty text block being typed into
    if (
      selectedBlock?.__typename === 'TypographyBlock' &&
      selectedBlock.content === ''
    ) {
      selectionRef.current = false
      return
    }
    selectCard()
    dispatch({ type: 'SetSelectedBlockAction', selectedBlock: selectedStep })
    dispatch({
      type: 'SetSelectedAttributeIdAction',
      selectedAttributeId: `${selectedStep?.id ?? ''}-next-block`
    })
    selectionRef.current = false
  }

  // Runs before the block's own tap handling, so selectedBlock is still what
  // was selected before this tap: a tap on the block that is already selected
  // starts editing its text, any other tap only selects.
  function handleBlockTapCapture(event: MouseEvent<HTMLElement>): void {
    if (selectedBlock == null) return
    const target = event.target as Partial<Element>
    const tappedId = target
      .closest?.('[data-testid^="SelectableWrapper-"]')
      ?.getAttribute('data-testid')
      ?.replace('SelectableWrapper-', '')
    if (tappedId === selectedBlock.id) startEditing(selectedBlock.id)
  }

  const theme =
    selectedStep != null ? getStepTheme(selectedStep, journey) : null

  const journeyTheme = journey?.journeyTheme
  const fontFamilies = useMemo(() => {
    if (journeyTheme == null) return

    return {
      headerFont: journeyTheme?.headerFont ?? '',
      bodyFont: journeyTheme?.bodyFont ?? '',
      labelFont: journeyTheme?.labelFont ?? ''
    }
  }, [journeyTheme])

  return (
    <Stack
      ref={containerRef}
      data-testid="ClassicCanvas"
      // a tap on the grey area around the card selects nothing
      onClick={selectNone}
      onMouseDown={() => {
        selectionRef.current = true
      }}
      sx={{
        height: '100%',
        width: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden'
      }}
    >
      {selectedStep != null && theme != null && scale > 0 && (
        <Box
          data-testid="ClassicCardFrame"
          onClick={(event) => {
            event.stopPropagation()
            handleSelectCard()
          }}
          sx={{
            animation: `${fadeIn} 300ms ease-in-out`,
            position: 'relative',
            flexShrink: 0,
            width: CARD_WIDTH,
            height: CARD_HEIGHT,
            transform: `scale(${scale})`,
            transformOrigin: 'center',
            // negative margins collapse the layout box to the scaled size
            my: calculateScaledMargin(CARD_HEIGHT, scale),
            mx: calculateScaledMargin(CARD_WIDTH, scale),
            borderRadius: 8,
            pointerEvents: showAnalytics === true ? 'none' : 'auto',
            transition: (theme) =>
              theme.transitions.create('outline', {
                duration: 200,
                delay: 100,
                easing: 'ease-out'
              }),
            outline: (theme) =>
              selection === 'card'
                ? `2px solid ${theme.palette.primary.main}`
                : 'none',
            outlineOffset: 4,
            bgcolor:
              theme.themeMode === ThemeMode.light
                ? 'secondary.main'
                : 'secondary.dark'
          }}
        >
          <FramePortal
            height="100%"
            width="100%"
            dir={rtl ? 'rtl' : 'ltr'}
            ref={frameRef}
            fontFamilies={fontFamilies}
            scrolling="no"
          >
            {({ document }) => (
              <ThemeProvider
                {...theme}
                rtl={rtl}
                locale={locale}
                fontFamilies={fontFamilies}
              >
                <Hotkeys document={document} />
                <ClassicSwipeFrameStyle document={document} />
                <Stack
                  key={selectedStep.id}
                  data-testid={`step-${selectedStep.id}`}
                  onClickCapture={handleBlockTapCapture}
                  sx={{
                    justifyContent: 'center',
                    position: 'relative',
                    width: 'calc(100% - 24px)',
                    height: 'calc(100vh - 24px)',
                    m: '12px'
                  }}
                >
                  <ThemeProvider
                    themeName={ThemeName.journeyUi}
                    themeMode={theme.themeMode}
                    rtl={rtl}
                    locale={locale}
                    nested
                  >
                    <StepHeader sx={{ minHeight: '42px', px: '6px' }} />
                  </ThemeProvider>
                  <DragDropWrapper>
                    <JourneyLocaleProvider locale={locale}>
                      <BlockRenderer
                        block={selectedStep}
                        wrappers={{
                          Wrapper: SelectableWrapper,
                          TypographyWrapper: ClassicInlineEditWrapper,
                          ButtonWrapper: ClassicInlineEditWrapper,
                          RadioQuestionWrapper: ClassicInlineEditWrapper,
                          RadioOptionWrapper: ClassicInlineEditWrapper,
                          MultiselectWrapper: ClassicInlineEditWrapper,
                          MultiselectOptionWrapper: ClassicInlineEditWrapper,
                          TextResponseWrapper: ClassicInlineEditWrapper,
                          SignUpWrapper: ClassicInlineEditWrapper,
                          VideoWrapper,
                          CardWrapper,
                          DragItemWrapper
                        }}
                      />
                    </JourneyLocaleProvider>
                  </DragDropWrapper>
                  <ThemeProvider
                    themeName={ThemeName.journeyUi}
                    themeMode={theme.themeMode}
                    rtl={rtl}
                    locale={locale}
                    nested
                  >
                    <StepFooter />
                  </ThemeProvider>
                </Stack>
              </ThemeProvider>
            )}
          </FramePortal>
        </Box>
      )}
    </Stack>
  )
}

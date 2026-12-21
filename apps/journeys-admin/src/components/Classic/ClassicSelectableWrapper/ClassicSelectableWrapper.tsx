import Box from '@mui/material/Box'
import { type MouseEvent, type ReactElement } from 'react'

import { type WrapperProps } from '@core/journeys/ui/BlockRenderer'
import { useEditor } from '@core/journeys/ui/EditorProvider'

/**
 * Makes a block of the card selectable, as the current editor's
 * SelectableWrapper does, with one difference: it draws no quick controls
 * inside the card. In the classic editor they sit outside the card (see
 * ClassicBlockControls).
 *
 * The selection rules and the outline are the current editor's, for its
 * mobile (not layered) layout.
 */
export function ClassicSelectableWrapper({
  block,
  children
}: WrapperProps): ReactElement {
  const {
    state: { selectedBlock },
    dispatch
  } = useEditor()

  const isSelectable =
    selectedBlock != null &&
    block.__typename !== 'StepBlock' &&
    block.__typename !== 'CardBlock' &&
    block.__typename !== 'IconBlock'

  if (!isSelectable) return <>{children}</>

  const isSelected = selectedBlock?.id === block.id
  const isOption =
    block.__typename === 'RadioOptionBlock' ||
    block.__typename === 'MultiselectOptionBlock'

  const isInlineEditable =
    block.__typename !== 'VideoBlock' &&
    block.__typename !== 'ImageBlock' &&
    block.__typename !== 'GridContainerBlock' &&
    block.__typename !== 'GridItemBlock'

  function selectBlock(): void {
    dispatch({ type: 'SetSelectedBlockAction', selectedBlock: block })
    dispatch({
      type: 'SetSelectedAttributeIdAction',
      selectedAttributeId: undefined
    })
  }

  function handleSelectBlock(event: MouseEvent<HTMLElement>): void {
    // a poll or multiselect is selected without stopping the tap, so the
    // option that was tapped can select itself next
    if (
      block.__typename === 'RadioQuestionBlock' ||
      block.__typename === 'MultiselectBlock'
    ) {
      selectBlock()
      return
    }

    // stops links from opening when an option is tapped
    event.stopPropagation()

    if (isOption) {
      const parentSelected = selectedBlock?.id === block.parentBlockId
      const siblingSelected =
        selectedBlock?.parentBlockId === block.parentBlockId

      // overrides the poll or multiselect selected during event capture
      if (isSelected)
        dispatch({ type: 'SetSelectedBlockAction', selectedBlock: block })
      else if (parentSelected || siblingSelected) selectBlock()
      return
    }

    if (isSelected && isInlineEditable) return
    selectBlock()
  }

  // Polls and grids don't stop the tap while it is captured: stop it here,
  // after their children have handled it.
  function handleBlockEvent(event: MouseEvent<HTMLElement>): void {
    event.stopPropagation()
  }

  const isVideo = block.__typename === 'VideoBlock'
  const videoOutlineStyles = isVideo
    ? {
        width: '100%',
        height: '100%',
        position: 'absolute',
        top: 0,
        left: 0,
        outline: 'none',
        borderRadius: '24px',
        overflow: 'hidden',
        my: '0px !important',
        '&::after': {
          content: '""',
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius: '24px',
          border: isSelected ? '2px solid #C52D3A' : '2px solid transparent',
          pointerEvents: 'none',
          zIndex: 2
        },
        '&:first-child': {
          '& > *': { zIndex: -1 }
        }
      }
    : {}

  let borderRadius = '4px'
  switch (block.__typename) {
    case 'RadioOptionBlock':
    case 'MultiselectOptionBlock':
      borderRadius = '8px'
      break
    case 'ImageBlock':
      borderRadius = '16px'
      break
    case 'SignUpBlock':
      borderRadius = '4px 4px 16px 16px'
      break
    case 'ButtonBlock':
      if (block.buttonVariant === 'contained') {
        if (block.size === 'large') borderRadius = '16px'
        if (block.size === 'medium') borderRadius = '12px'
        if (block.size === 'small') borderRadius = '8px'
      }
  }

  return (
    <Box
      // ClassicCanvas and ClassicBlockControls find a block by this test id,
      // which is the current editor's
      data-testid={`SelectableWrapper-${block.id}`}
      className={
        isOption
          ? 'MuiButtonGroup-root MuiButtonGroup-grouped MuiButtonGroup-groupedVertical'
          : ''
      }
      // a button draws its own outline
      {...(block.__typename !== 'ButtonBlock' && {
        sx: {
          borderRadius,
          outline: '2px solid',
          outlineColor: isSelected ? '#C52D3A' : 'transparent',
          outlineOffset: '5px',
          transition: (theme) => theme.transitions.create('outline-color'),
          zIndex: isSelected ? 1 : 0,
          ...videoOutlineStyles
        }
      })}
      onClickCapture={handleSelectBlock}
      onClick={handleBlockEvent}
      onMouseDown={handleBlockEvent}
    >
      {children}
    </Box>
  )
}

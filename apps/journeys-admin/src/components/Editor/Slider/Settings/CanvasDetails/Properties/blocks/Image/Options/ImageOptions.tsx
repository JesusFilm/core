import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import pick from 'lodash/pick'
import { ReactElement } from 'react'

import type { TreeBlock } from '@core/journeys/ui/block'
import { useCommand } from '@core/journeys/ui/CommandProvider'
import { useEditor } from '@core/journeys/ui/EditorProvider'
import { IMAGE_FIELDS } from '@core/journeys/ui/Image/imageFields'

import { BlockFields_ImageBlock as ImageBlock } from '../../../../../../../../../../__generated__/BlockFields'
import { ImageBlockUpdateInput } from '../../../../../../../../../../__generated__/globalTypes'
import {
  ImageBlockUpdate,
  ImageBlockUpdateVariables
} from '../../../../../../../../../../__generated__/ImageBlockUpdate'
import { ImageSource } from '../../../../../Drawer/ImageSource'
import { FocalPoint } from '../../Card/BackgroundMedia/Image/FocalPoint'
import { ZoomImage } from '../../Card/BackgroundMedia/Image/ZoomImage/ZoomImage'

export const IMAGE_BLOCK_UPDATE = gql`
  ${IMAGE_FIELDS}
  mutation ImageBlockUpdate($id: ID!, $input: ImageBlockUpdateInput!) {
    imageBlockUpdate(id: $id, input: $input) {
      id
      ...ImageFields
    }
  }
`

export function ImageOptions(): ReactElement {
  const [imageBlockUpdate] = useMutation<
    ImageBlockUpdate,
    ImageBlockUpdateVariables
  >(IMAGE_BLOCK_UPDATE)
  const {
    state: { selectedBlock, selectedStep },
    dispatch
  } = useEditor()
  const { add } = useCommand()

  const imageBlock = selectedBlock as TreeBlock<ImageBlock>

  async function deleteImageBlock(): Promise<void> {
    await updateImageBlock({ src: null, alt: '' })
  }

  // undoBlock defaults to the current block; pass the pre-preview block when
  // the cache already holds previewed values.
  function updateImageBlock(
    input: ImageBlockUpdateInput,
    shouldFocus = true,
    undoBlock?: ImageBlock
  ): void {
    const block: ImageBlock = {
      ...imageBlock,
      ...input,
      alt: input.alt ?? imageBlock.alt,
      blurhash: input.blurhash ?? imageBlock.blurhash,
      height: input.height ?? imageBlock.height,
      width: input.width ?? imageBlock.width
    }

    // A live select from the secondary image drawer skips the refocus so the
    // card does not slide back into view; undo/redo always refocus to show the
    // change, matching the rest of the editor.
    function update(
      block: ImageBlock,
      focus: boolean,
      actionContext?: Record<string, unknown>
    ): void {
      if (focus)
        dispatch({
          type: 'SetEditorFocusAction',
          selectedBlock,
          selectedStep
        })
      void imageBlockUpdate({
        variables: {
          id: imageBlock.id,
          input: pick(block, Object.keys(input))
        },
        optimisticResponse: {
          imageBlockUpdate: block
        },
        context: actionContext
      })
    }

    add({
      parameters: {
        execute: block,
        undo: undoBlock ?? imageBlock
      },
      execute: (block, actionContext?: Record<string, unknown>) =>
        update(block, shouldFocus, actionContext),
      undo: (block, actionContext?: Record<string, unknown>) =>
        update(block, true, actionContext),
      redo: (block, actionContext?: Record<string, unknown>) =>
        update(block, true, actionContext)
    })
  }

  return (
    <Box sx={{ px: 4, pb: 4 }}>
      <Stack
        direction="column"
        sx={{
          gap: 4
        }}
      >
        <ImageSource
          selectedBlock={imageBlock}
          onChange={async (input, shouldFocus) =>
            updateImageBlock(input, shouldFocus)
          }
          onDelete={deleteImageBlock}
        />
        <FocalPoint
          imageBlock={imageBlock}
          updateImageBlock={updateImageBlock}
        />
        <ZoomImage
          imageBlock={imageBlock}
          updateImageBlock={updateImageBlock}
        />
      </Stack>
    </Box>
  )
}

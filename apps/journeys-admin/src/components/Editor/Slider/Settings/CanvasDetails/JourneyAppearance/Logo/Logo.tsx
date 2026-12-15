import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import Slider from '@mui/material/Slider'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import pick from 'lodash/pick'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'

import { useCommand } from '@core/journeys/ui/CommandProvider'
import { IMAGE_FIELDS } from '@core/journeys/ui/Image/imageFields'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import DiamondIcon from '@core/shared/ui/icons/Diamond'

import { BlockFields_ImageBlock as ImageBlock } from '../../../../../../../../__generated__/BlockFields'
import {
  ImageBlockCreateInput,
  ImageBlockUpdateInput,
  JourneyUpdateInput
} from '../../../../../../../../__generated__/globalTypes'
import {
  ImageBlockUpdate,
  ImageBlockUpdateVariables
} from '../../../../../../../../__generated__/ImageBlockUpdate'
import {
  LogoBlockCreate,
  LogoBlockCreateVariables
} from '../../../../../../../../__generated__/LogoBlockCreate'
import { blockCreateUpdate } from '../../../../../../../libs/blockCreateUpdate'
import { ImageSource } from '../../../Drawer/ImageSource'
import { Accordion } from '../../Properties/Accordion'
import { FocalPoint } from '../../Properties/blocks/Card/BackgroundMedia/Image/FocalPoint'
import { ZoomImage } from '../../Properties/blocks/Card/BackgroundMedia/Image/ZoomImage'
import { IMAGE_BLOCK_UPDATE } from '../../Properties/blocks/Image/Options/ImageOptions'

export const LOGO_BLOCK_CREATE = gql`
  ${IMAGE_FIELDS}
  mutation LogoBlockCreate(
    $id: ID!
    $imageBlockCreateInput: ImageBlockCreateInput!
    $journeyUpdateInput: JourneyUpdateInput!
  ) {
    imageBlockCreate(input: $imageBlockCreateInput) {
      ...ImageFields
    }
    journeyUpdate(id: $id, input: $journeyUpdateInput) {
      id
      logoImageBlock {
        id
      }
    }
  }
`

export function Logo(): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { journey } = useJourney()
  const { add } = useCommand()

  const [logoBlockCreate] = useMutation<
    LogoBlockCreate,
    LogoBlockCreateVariables
  >(LOGO_BLOCK_CREATE)
  const [imageBlockUpdate] = useMutation<
    ImageBlockUpdate,
    ImageBlockUpdateVariables
  >(IMAGE_BLOCK_UPDATE)

  const imageBlock = journey?.logoImageBlock

  function createImageBlock(input: ImageBlockUpdateInput): void {
    if (journey == null) return

    const imageBlockCreateInput: ImageBlockCreateInput = {
      ...input,
      id: uuidv4(),
      journeyId: journey.id,
      parentBlockId: null,
      alt: input.alt ?? 'journey logo',
      scale: 100
    }

    const journeyUpdateInput: JourneyUpdateInput = {
      logoImageBlockId: imageBlockCreateInput.id
    }

    const newImageBlock: ImageBlock = {
      __typename: 'ImageBlock',
      id: imageBlockCreateInput.id ?? '',
      parentBlockId: null,
      parentOrder: null,
      src: imageBlockCreateInput.src ?? '',
      alt: imageBlockCreateInput.alt ?? '',
      width: imageBlockCreateInput.width ?? 0,
      height: imageBlockCreateInput.height ?? 0,
      blurhash: imageBlockCreateInput.blurhash ?? '',
      scale: 100,
      focalLeft: 50,
      focalTop: 50,
      customizable: null
    }

    add({
      parameters: {
        execute: newImageBlock,
        undo: newImageBlock,
        redo: newImageBlock
      },
      execute(block, actionContext?: Record<string, unknown>) {
        void logoBlockCreate({
          variables: {
            id: journey.id,
            imageBlockCreateInput,
            journeyUpdateInput
          },
          optimisticResponse: {
            imageBlockCreate: block,
            journeyUpdate: {
              __typename: 'Journey',
              id: journey.id,
              logoImageBlock: block
            }
          },
          update(cache, { data }) {
            blockCreateUpdate(cache, journey.id, data?.imageBlockCreate)
          },
          context: actionContext
        })
      },
      undo(block, actionContext?: Record<string, unknown>) {
        void imageBlockUpdate({
          variables: {
            id: block.id,
            input: {
              src: null
            }
          },
          context: actionContext
        })
      },
      redo(block, actionContext?: Record<string, unknown>) {
        void imageBlockUpdate({
          variables: {
            id: block.id,
            input: {
              src: block.src
            }
          },
          context: actionContext
        })
      }
    })
  }

  // undoBlock defaults to the current block; pass the pre-preview block when
  // the cache already holds previewed values.
  // Logo changes never move editor focus, so shouldFocus is unused.
  function updateImageBlock(
    input: ImageBlockUpdateInput,
    _shouldFocus?: boolean,
    undoBlock?: ImageBlock
  ): void {
    if (imageBlock == null) return

    const block: ImageBlock = {
      ...imageBlock,
      ...input,
      alt: input.alt ?? imageBlock.alt,
      blurhash: input.blurhash ?? imageBlock.blurhash,
      height: input.height ?? imageBlock.height,
      width: input.width ?? imageBlock.width,
      scale: input.scale ?? imageBlock.scale
    }

    add({
      parameters: {
        execute: block,
        undo: undoBlock ?? imageBlock
      },
      execute(block, actionContext?: Record<string, unknown>) {
        void imageBlockUpdate({
          variables: {
            id: imageBlock.id,
            input: pick(block, [
              ...Object.keys(input),
              'width',
              'height',
              'blurhash'
            ])
          },
          optimisticResponse: {
            imageBlockUpdate: block
          },
          context: actionContext
        })
      }
    })
  }

  function handleImageChange(input: ImageBlockUpdateInput): void {
    if (imageBlock == null) {
      createImageBlock(input)
    } else {
      updateImageBlock(input)
    }
  }
  async function deleteImageBlock(): Promise<void> {
    updateImageBlock({ src: null, alt: '' })
  }

  return (
    <Accordion id="logo" icon={<DiamondIcon />} name={t('Logo')}>
      <Stack
        data-testid="Logo"
        sx={{
          gap: 4,
          p: 4,
          pt: 2
        }}
      >
        <ImageSource
          selectedBlock={imageBlock}
          onChange={async (input) => handleImageChange(input)}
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
    </Accordion>
  )
}

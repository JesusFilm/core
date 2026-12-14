import { useTranslation } from 'next-i18next/pages'
import { type ComponentProps, type ReactElement, cloneElement } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'
import { Typography } from '@core/journeys/ui/Typography'

import { InlineEditWrapper } from '../../Editor/Slider/Content/Canvas/InlineEditWrapper'
import { useClassicSelection } from '../ClassicSelectionProvider'

type ClassicInlineEditWrapperProps = ComponentProps<typeof InlineEditWrapper>

/**
 * The current editor swaps a block for its text field as soon as the block is
 * selected, which on a phone brings the keyboard up on the first tap. Here
 * the first tap only selects: the text field appears once the selected block
 * is tapped again (see ClassicSelectionProvider's editingBlockId).
 *
 * Polls and multiselects go straight to the current editor's wrapper: their
 * edit view holds no text field, only their options and the add-option row.
 */
export function ClassicInlineEditWrapper({
  block,
  children
}: ClassicInlineEditWrapperProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const {
    state: { selectedBlock }
  } = useEditor()
  const { editingBlockId } = useClassicSelection()

  const isOptionsContainer =
    block.__typename === 'RadioQuestionBlock' ||
    block.__typename === 'MultiselectBlock'
  const selected = selectedBlock?.id === block.id

  if (isOptionsContainer || !selected || editingBlockId === block.id)
    return <InlineEditWrapper block={block}>{children}</InlineEditWrapper>

  // selected but not being edited: shown as when it is not selected
  if (block.__typename === 'TypographyBlock')
    return (
      <Typography {...block} placeholderText={t('Add your text here...')} />
    )

  // A button draws its own selection outline, and only when it is given an
  // editable label: hand it a plain one, so it is outlined without a field.
  if (block.__typename === 'ButtonBlock')
    return cloneElement(
      children as ReactElement<{ editableLabel: ReactElement }>,
      {
        editableLabel: (
          <>{block.label !== '' ? block.label : t('Edit text...')}</>
        )
      }
    )

  return children
}

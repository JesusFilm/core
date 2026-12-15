import Box from '@mui/material/Box'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useState } from 'react'

import { WrapperProps } from '@core/journeys/ui/BlockRenderer'
import { useEditor } from '@core/journeys/ui/EditorProvider'
import { Typography } from '@core/journeys/ui/Typography'

import { ButtonFields } from '../../../../../../../__generated__/ButtonFields'
import { MultiselectFields } from '../../../../../../../__generated__/MultiselectFields'
import { MultiselectOptionFields } from '../../../../../../../__generated__/MultiselectOptionFields'
import { RadioOptionFields } from '../../../../../../../__generated__/RadioOptionFields'
import { RadioQuestionFields } from '../../../../../../../__generated__/RadioQuestionFields'
import { SignUpFields } from '../../../../../../../__generated__/SignUpFields'
import { TextResponseFields } from '../../../../../../../__generated__/TextResponseFields'
import { TypographyFields } from '../../../../../../../__generated__/TypographyFields'
import { useEditorSnapshotGeneration } from '../../../../../../libs/useAdminJourneyQuery/editorSnapshot'

import { ButtonEdit } from './ButtonEdit'
import { MultiselectEdit } from './MultiselectEdit'
import { MultiselectOptionEdit } from './MultiselectOptionEdit'
import { RadioOptionEdit } from './RadioOptionEdit'
import { RadioQuestionEdit } from './RadioQuestionEdit'
import { SignUpEdit } from './SignUpEdit'
import { TypographyEdit } from './TypographyEdit'

interface InlineEditWrapperProps
  extends WrapperProps<
    | TypographyFields
    | ButtonFields
    | RadioQuestionFields
    | RadioOptionFields
    | TextResponseFields
    | SignUpFields
    | MultiselectFields
    | MultiselectOptionFields
  > {}

export function InlineEditWrapper({
  block,
  children
}: InlineEditWrapperProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const generation = useEditorSnapshotGeneration()
  const [editingGeneration, setEditingGeneration] = useState(generation)
  const {
    state: { selectedBlock }
  } = useEditor()

  const isSelected =
    selectedBlock?.id === block.id ||
    ((block.__typename === 'RadioQuestionBlock' ||
      block.__typename === 'MultiselectBlock') &&
      selectedBlock?.parentBlockId === block.id)
  const showEditable = editingGeneration === generation && isSelected
  const canResume = isSelected && !showEditable

  let component = children

  switch (block.__typename) {
    case 'TypographyBlock':
      component = showEditable ? (
        <TypographyEdit {...block} />
      ) : (
        <Typography {...block} placeholderText={t('Add your text here...')} />
      )
      break
    case 'ButtonBlock':
      if (showEditable) component = <ButtonEdit {...block} />
      break
    case 'RadioOptionBlock':
      if (showEditable) component = <RadioOptionEdit {...block} />
      break
    case 'RadioQuestionBlock':
      if (showEditable)
        component = (
          <RadioQuestionEdit
            {...block}
            wrappers={(children.props as any).wrappers}
          />
        )
      break
    case 'SignUpBlock':
      if (showEditable) component = <SignUpEdit {...block} />
      break
    case 'MultiselectBlock':
      if (showEditable)
        component = (
          <MultiselectEdit
            {...block}
            wrappers={(children.props as any).wrappers}
          />
        )
      break
    case 'MultiselectOptionBlock':
      if (showEditable) component = <MultiselectOptionEdit {...block} />
      break
  }

  return (
    <Box
      sx={{ display: canResume ? 'block' : 'contents' }}
      role={canResume ? 'button' : undefined}
      tabIndex={canResume ? 0 : undefined}
      aria-label={canResume ? t('Edit text') : undefined}
      onPointerDownCapture={() => setEditingGeneration(generation)}
      onClick={() => {
        if (canResume) setEditingGeneration(generation)
      }}
      onKeyDown={(event) => {
        if (!canResume || !['Enter', ' '].includes(event.key)) return
        event.preventDefault()
        setEditingGeneration(generation)
      }}
    >
      {component}
    </Box>
  )
}

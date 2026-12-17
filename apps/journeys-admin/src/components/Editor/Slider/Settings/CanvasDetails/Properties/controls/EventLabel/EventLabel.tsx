import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import FormControl from '@mui/material/FormControl'
import FormHelperText from '@mui/material/FormHelperText'
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select, { SelectChangeEvent } from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'

import { useCommand } from '@core/journeys/ui/CommandProvider'
import { useEditor } from '@core/journeys/ui/EditorProvider'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import ChevronDownIcon from '@core/shared/ui/icons/ChevronDown'

import {
  EventLabelButtonEventLabelUpdate,
  EventLabelButtonEventLabelUpdateVariables
} from '../../../../../../../../../__generated__/EventLabelButtonEventLabelUpdate'
import {
  EventLabelCardEventLabelUpdate,
  EventLabelCardEventLabelUpdateVariables
} from '../../../../../../../../../__generated__/EventLabelCardEventLabelUpdate'
import {
  EventLabelRadioOptionEventLabelUpdate,
  EventLabelRadioOptionEventLabelUpdateVariables
} from '../../../../../../../../../__generated__/EventLabelRadioOptionEventLabelUpdate'
import {
  EventLabelVideoEndEventLabelUpdate,
  EventLabelVideoEndEventLabelUpdateVariables
} from '../../../../../../../../../__generated__/EventLabelVideoEndEventLabelUpdate'
import {
  EventLabelVideoStartEventLabelUpdate,
  EventLabelVideoStartEventLabelUpdateVariables
} from '../../../../../../../../../__generated__/EventLabelVideoStartEventLabelUpdate'
import { BlockEventLabel } from '../../../../../../../../../__generated__/globalTypes'
import { useJourneyCustomTrackingLabels } from '../../../../../../../../libs/useTemplateLabelsQuery'
import { CustomTrackingLabels } from '../../../../../../../CustomTrackingLabels'

import type { EventLabelOption, EventLabelType } from './utils/eventLabels'
import { getCurrentEventLabel } from './utils/getCurrentEventLabel'
import { getEventLabelOption } from './utils/getEventLabelOption'
import { getFilteredEventLabels } from './utils/getFilteredEventLabels'

interface EventLabelProps {
  videoActionType?: 'start' | 'complete'
  label?: string
  showHelperText?: boolean
}

export const EVENT_LABEL_CARD_EVENT_LABEL_UPDATE = gql`
  mutation EventLabelCardEventLabelUpdate(
    $id: ID!
    $eventLabel: BlockEventLabel
  ) {
    cardBlockUpdate(id: $id, input: { eventLabel: $eventLabel }) {
      id
      eventLabel
    }
  }
`

export const EVENT_LABEL_BUTTON_EVENT_LABEL_UPDATE = gql`
  mutation EventLabelButtonEventLabelUpdate(
    $id: ID!
    $eventLabel: BlockEventLabel
  ) {
    buttonBlockUpdate(id: $id, input: { eventLabel: $eventLabel }) {
      id
      eventLabel
    }
  }
`

export const EVENT_LABEL_RADIO_OPTION_EVENT_LABEL_UPDATE = gql`
  mutation EventLabelRadioOptionEventLabelUpdate(
    $id: ID!
    $eventLabel: BlockEventLabel
  ) {
    radioOptionBlockUpdate(id: $id, input: { eventLabel: $eventLabel }) {
      id
      eventLabel
    }
  }
`

export const EVENT_LABEL_VIDEO_START_EVENT_LABEL_UPDATE = gql`
  mutation EventLabelVideoStartEventLabelUpdate(
    $id: ID!
    $eventLabel: BlockEventLabel
  ) {
    videoBlockUpdate(id: $id, input: { eventLabel: $eventLabel }) {
      id
      eventLabel
      endEventLabel
    }
  }
`

export const EVENT_LABEL_VIDEO_END_EVENT_LABEL_UPDATE = gql`
  mutation EventLabelVideoEndEventLabelUpdate(
    $id: ID!
    $endEventLabel: BlockEventLabel
  ) {
    videoBlockUpdate(id: $id, input: { endEventLabel: $endEventLabel }) {
      id
      eventLabel
      endEventLabel
    }
  }
`

export function EventLabel({
  videoActionType,
  label,
  showHelperText = true
}: EventLabelProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const {
    state: { selectedBlock, selectedStep },
    dispatch
  } = useEditor()
  const { add } = useCommand()
  const { journey } = useJourney()
  const customLabels = useJourneyCustomTrackingLabels()

  const [cardEventLabelUpdate] = useMutation<
    EventLabelCardEventLabelUpdate,
    EventLabelCardEventLabelUpdateVariables
  >(EVENT_LABEL_CARD_EVENT_LABEL_UPDATE)

  const [buttonEventLabelUpdate] = useMutation<
    EventLabelButtonEventLabelUpdate,
    EventLabelButtonEventLabelUpdateVariables
  >(EVENT_LABEL_BUTTON_EVENT_LABEL_UPDATE)

  const [radioOptionEventLabelUpdate] = useMutation<
    EventLabelRadioOptionEventLabelUpdate,
    EventLabelRadioOptionEventLabelUpdateVariables
  >(EVENT_LABEL_RADIO_OPTION_EVENT_LABEL_UPDATE)

  const [videoStartEventLabelUpdate] = useMutation<
    EventLabelVideoStartEventLabelUpdate,
    EventLabelVideoStartEventLabelUpdateVariables
  >(EVENT_LABEL_VIDEO_START_EVENT_LABEL_UPDATE)

  const [videoEndEventLabelUpdate] = useMutation<
    EventLabelVideoEndEventLabelUpdate,
    EventLabelVideoEndEventLabelUpdateVariables
  >(EVENT_LABEL_VIDEO_END_EVENT_LABEL_UPDATE)

  function handleChange(event: SelectChangeEvent): void {
    const currentBlock =
      selectedBlock?.__typename === 'StepBlock'
        ? selectedBlock?.children[0]
        : selectedBlock
    if (currentBlock == null) return

    const previousEventLabel = getCurrentEventLabel(
      t,
      currentBlock,
      videoActionType,
      customLabels
    )

    // Convert string to EventLabelType
    const eventLabelType: EventLabelType | null =
      event.target.value === 'none'
        ? 'none'
        : Object.values(BlockEventLabel).includes(
              event.target.value as BlockEventLabel
            )
          ? (event.target.value as BlockEventLabel)
          : null

    const nextEventLabel = getEventLabelOption(t, eventLabelType, customLabels)
    if (previousEventLabel.type === nextEventLabel.type) return

    const blockId = currentBlock.id
    const blockTypename = currentBlock.__typename

    add({
      parameters: {
        execute: { eventLabelType: nextEventLabel.type },
        undo: { eventLabelType: previousEventLabel.type }
      },
      execute({ eventLabelType }, actionContext?: Record<string, unknown>) {
        const eventLabel: BlockEventLabel | null =
          eventLabelType === 'none' ? null : eventLabelType

        dispatch({
          type: 'SetEditorFocusAction',
          selectedBlock: currentBlock,
          selectedStep
        })

        switch (blockTypename) {
          case 'CardBlock':
            void cardEventLabelUpdate({
              variables: { id: currentBlock.id, eventLabel },
              optimisticResponse: {
                cardBlockUpdate: {
                  __typename: 'CardBlock',
                  id: currentBlock.id,
                  eventLabel
                }
              },
              context: actionContext
            })
            return
          case 'ButtonBlock':
            void buttonEventLabelUpdate({
              variables: { id: blockId, eventLabel },
              optimisticResponse: {
                buttonBlockUpdate: {
                  __typename: 'ButtonBlock',
                  id: blockId,
                  eventLabel
                }
              },
              context: actionContext
            })
            return
          case 'RadioOptionBlock':
            void radioOptionEventLabelUpdate({
              variables: { id: blockId, eventLabel },
              optimisticResponse: {
                radioOptionBlockUpdate: {
                  __typename: 'RadioOptionBlock',
                  id: blockId,
                  eventLabel
                }
              },
              context: actionContext
            })
            return
          case 'VideoBlock': {
            if (videoActionType === 'complete') {
              void videoEndEventLabelUpdate({
                variables: { id: blockId, endEventLabel: eventLabel },
                optimisticResponse: {
                  videoBlockUpdate: {
                    __typename: 'VideoBlock',
                    id: blockId,
                    eventLabel: currentBlock.eventLabel ?? null,
                    endEventLabel: eventLabel
                  }
                },
                context: actionContext
              })
              return
            }
            void videoStartEventLabelUpdate({
              variables: { id: blockId, eventLabel },
              optimisticResponse: {
                videoBlockUpdate: {
                  __typename: 'VideoBlock',
                  id: blockId,
                  eventLabel,
                  endEventLabel: currentBlock.endEventLabel ?? null
                }
              },
              context: actionContext
            })
            return
          }
          default:
            return
        }
      }
    })
  }

  const currentBlock =
    selectedBlock?.__typename === 'StepBlock'
      ? selectedBlock?.children[0]
      : selectedBlock

  const currentEventLabel = getCurrentEventLabel(
    t,
    currentBlock,
    videoActionType,
    customLabels
  )

  const filteredEventLabels: EventLabelOption[] = getFilteredEventLabels(
    t,
    currentBlock,
    videoActionType,
    customLabels
  )

  const displayLabel = label ?? t('Event to track:')

  return (
    <>
      <Stack sx={{ px: 4, pt: 0, pb: 3 }} data-testid="EventLabelSelect">
        <FormControl variant="filled">
          <InputLabel sx={{ '&.MuiFormLabel-root': { lineHeight: 1.5 } }}>
            {displayLabel}
          </InputLabel>

          <Select
            onChange={handleChange}
            value={currentEventLabel.type}
            IconComponent={ChevronDownIcon}
          >
            {filteredEventLabels.map(({ type, label }) => {
              return (
                <MenuItem key={`event-label-${type}`} value={type}>
                  {label}
                </MenuItem>
              )
            })}
          </Select>
          {showHelperText && (
            <FormHelperText sx={{ mb: 2, mt: 3 }}>
              {t(
                'Pick the event label you want to appear in analytics. Tracking covers user actions in every project created from your template.'
              )}
            </FormHelperText>
          )}
        </FormControl>
        {journey?.template === true && videoActionType !== 'start' && (
          <CustomTrackingLabels />
        )}
      </Stack>
    </>
  )
}

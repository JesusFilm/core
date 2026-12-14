import Divider from '@mui/material/Divider'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useTranslation } from 'next-i18next/pages'
import { type ReactElement, useState } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { useFlags } from '@core/shared/ui/FlagsProvider'
import Plus2Icon from '@core/shared/ui/icons/Plus2'

import { useClassicKeyboard } from '../ClassicKeyboardProvider'
import { useClassicSelection } from '../ClassicSelectionProvider'
import { CLASSIC_BOTTOM_TOOLBAR_HEIGHT } from '../constants'
import { useClassicCreateCard } from '../libs/useClassicCreateCard'

import { ClassicAddBlockItems } from './ClassicAddBlockItems'
import { ClassicCardActions } from './ClassicCardActions'
import { ClassicSecondaryToolbar } from './ClassicSecondaryToolbar'
import { ClassicToolbarItem } from './ClassicToolbarItem'
import {
  type ClassicSection,
  getClassicSections
} from './utils/getClassicSections'

interface OpenSection {
  /** the selection the section belongs to: the row closes when it changes */
  owner: string
  section: ClassicSection
}

/**
 * The classic editor's bottom toolbar. Its items follow the selection:
 * - nothing selected: + (new card), then the add-block items
 * - card selected: Duplicate and Delete card, then the card's sections
 * - block selected: that block's property sections
 *
 * Tapping a section opens the secondary toolbar, a second row directly above.
 * Both rows hide while the keyboard is open; the space they sit in is kept,
 * so the card does not move or change size.
 */
export function ClassicBottomToolbar(): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const {
    state: { selectedStep, selectedBlock }
  } = useEditor()
  const { journey } = useJourney()
  const { aiChatEditor, editJourneyTrackingMetrics } = useFlags()
  const { selection } = useClassicSelection()
  const { keyboardOpen } = useClassicKeyboard()
  const createCard = useClassicCreateCard()
  const [openSection, setOpenSection] = useState<OpenSection>()

  const card = selectedStep?.children.find(
    (block) => block.__typename === 'CardBlock'
  )
  const sectionsBlock =
    selection === 'block'
      ? selectedBlock
      : selection === 'card'
        ? card
        : undefined
  const owner = `${selection}:${sectionsBlock?.id ?? ''}`

  // the secondary toolbar closes for good when the selection changes
  if (openSection != null && openSection.owner !== owner)
    setOpenSection(undefined)

  if (keyboardOpen) return <></>

  const sections = getClassicSections(sectionsBlock, {
    t,
    showTracking: journey?.template === true || editJourneyTrackingMetrics,
    showAiChat: aiChatEditor
  })
  const open = openSection?.owner === owner ? openSection.section : undefined

  function handleSectionClick(section: ClassicSection): void {
    setOpenSection(open?.id === section.id ? undefined : { owner, section })
  }

  return (
    <Stack
      data-testid="ClassicBottomToolbar"
      sx={{ height: '100%', justifyContent: 'flex-end' }}
    >
      {open != null && (
        <ClassicSecondaryToolbar
          label={open.label}
          onClose={() => setOpenSection(undefined)}
        />
      )}
      <Stack
        direction="row"
        role="toolbar"
        aria-label={t('Editing toolbar')}
        data-testid={`ClassicBottomToolbar-${selection}`}
        sx={{
          flexShrink: 0,
          height: CLASSIC_BOTTOM_TOOLBAR_HEIGHT,
          alignItems: 'center',
          px: 1,
          boxSizing: 'border-box',
          overflowX: 'auto',
          overflowY: 'hidden',
          scrollbarWidth: 'none',
          '&::-webkit-scrollbar': { display: 'none' },
          backgroundColor: 'background.paper',
          borderTop: (theme) => `1px solid ${theme.palette.divider}`
        }}
      >
        {selection === 'none' && (
          <>
            <ClassicToolbarItem
              icon={<Plus2Icon />}
              ariaLabel={t('New Card')}
              onClick={createCard}
              testId="ClassicNewCard"
            />
            <Divider orientation="vertical" flexItem sx={{ my: 4, mx: 1 }} />
            <ClassicAddBlockItems />
          </>
        )}
        {selection === 'card' && selectedStep != null && (
          <>
            <ClassicCardActions step={selectedStep} />
            <Divider orientation="vertical" flexItem sx={{ my: 4, mx: 1 }} />
          </>
        )}
        {sections.map((section) => (
          <ClassicToolbarItem
            key={section.id}
            icon={section.icon}
            label={section.label}
            selected={open?.id === section.id}
            onClick={() => handleSectionClick(section)}
            testId={`ClassicSection-${section.id}`}
          />
        ))}
        {selection === 'block' && sections.length === 0 && (
          <Typography variant="caption" sx={{ px: 3, color: 'text.secondary' }}>
            {t('Edit the option label directly on the canvas.')}
          </Typography>
        )}
      </Stack>
    </Stack>
  )
}

import Box from '@mui/material/Box'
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
import {
  CLASSIC_BOTTOM_SPACE,
  CLASSIC_BOTTOM_TOOLBAR_HEIGHT
} from '../constants'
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
 * Selecting a block that has only one section opens it without a tap.
 * The two rows' space is always kept below the card, so opening the second
 * row never moves it. While the keyboard is open both rows and their space
 * go, and the card grows into the room they leave.
 */
export function ClassicBottomToolbar(): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const {
    state: { selectedStep, selectedBlock }
  } = useEditor()
  const { journey } = useJourney()
  const { editJourneyTrackingMetrics } = useFlags()
  const { selection } = useClassicSelection()
  const { keyboardOpen } = useClassicKeyboard()
  const createCard = useClassicCreateCard()
  const [openSection, setOpenSection] = useState<OpenSection>()
  const [lastOwner, setLastOwner] = useState<string>()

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

  const sections = getClassicSections(sectionsBlock, {
    t,
    showTracking: journey?.template === true || editJourneyTrackingMetrics
  })

  // When the selection changes the secondary toolbar closes for good, with
  // one exception: a block with a single property has nothing to choose
  // between, so its one section opens straight away.
  if (lastOwner !== owner) {
    setLastOwner(owner)
    setOpenSection(
      selection === 'block' && sections.length === 1
        ? { owner, section: sections[0] }
        : undefined
    )
  }

  if (keyboardOpen) return <></>

  const open = openSection?.owner === owner ? openSection.section : undefined

  function handleSectionClick(section: ClassicSection): void {
    setOpenSection(open?.id === section.id ? undefined : { owner, section })
  }

  return (
    <Stack
      data-testid="ClassicBottomToolbar"
      sx={{ height: CLASSIC_BOTTOM_SPACE, justifyContent: 'flex-end' }}
    >
      {/* Below the page: white wherever the browser shows past the bottom
          toolbar, such as behind Safari's address bar. */}
      <Box
        data-testid="ClassicBottomUnderlay"
        sx={{
          position: 'fixed',
          top: '100svh',
          left: 0,
          right: 0,
          height: '50vh',
          pointerEvents: 'none',
          backgroundColor: 'background.paper'
        }}
      />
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

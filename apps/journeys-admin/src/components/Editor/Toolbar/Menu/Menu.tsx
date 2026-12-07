import { gql } from '@apollo/client'
import { useQuery } from '@apollo/client/react'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import MuiMenu from '@mui/material/Menu'
import { Theme } from '@mui/material/styles'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTranslation } from 'next-i18next/pages'
import { MouseEvent, ReactElement, useState } from 'react'

import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { useTeam } from '@core/journeys/ui/TeamProvider'
import MoreIcon from '@core/shared/ui/icons/More'

import { GetRole } from '../../../../../__generated__/GetRole'
import { Role } from '../../../../../__generated__/globalTypes'
import { User } from '../../../../libs/auth'
import { getIsLocalTemplate } from '../../../../libs/getIsLocalTemplate'
import { HelpScoutBeacon } from '../../../HelpScoutBeacon'
import { AccessItem } from '../Items/AccessItem'
import { AnalyticsItem } from '../Items/AnalyticsItem'
import { CopyLinkItem } from '../Items/CopyLinkItem'
import { CreateTemplateItem } from '../Items/CreateTemplateItem'
import { DetailsItem } from '../Items/DetailsItem'
import { ShareItem } from '../Items/ShareItem'
import { StrategyItem } from '../Items/StrategyItem'
import { TemplateSettingsItem } from '../Items/TemplateSettingsItem'
import { JourneyDetails } from '../JourneyDetails'

export const GET_ROLE = gql`
  query GetRole {
    getUserRole {
      id
      userId
      roles
    }
  }
`

interface MenuProps {
  user?: User | null
  onJourneyDetailsClick?: () => void
}

export function Menu({ user, onJourneyDetailsClick }: MenuProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const mdUp = useMediaQuery((theme: Theme) => theme.breakpoints.up('md'))
  const { journey } = useJourney()
  const { data } = useQuery<GetRole>(GET_ROLE)
  const isPublisher = data?.getUserRole?.roles?.includes(Role.publisher)
  const { activeTeam } = useTeam()
  const sharedWithMeTeam = activeTeam?.id == null

  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const isTemplate = journey?.template === true
  const isLocalTemplate = getIsLocalTemplate(journey)

  function handleShowMenu(event: MouseEvent<HTMLElement>): void {
    setAnchorEl(event.currentTarget)
  }
  function handleCloseMenu(): void {
    setAnchorEl(null)
  }

  function handleJourneyDetailsClick(): void {
    onJourneyDetailsClick?.()
    handleCloseMenu()
  }

  return (
    <>
      <IconButton
        id="edit-journey-actions"
        aria-label={t('Edit Journey Actions')}
        aria-controls="edit-journey-actions"
        aria-haspopup="true"
        aria-expanded={anchorEl != null ? 'true' : undefined}
        onClick={handleShowMenu}
        disabled={journey == null}
        data-testid="ToolbarMenuButton"
      >
        <MoreIcon data-testid="MoreIcon" />
      </IconButton>
      <MuiMenu
        id="edit-journey-actions"
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={handleCloseMenu}
        keepMounted
        sx={{
          '& .MuiList-root': {
            py: 2
          }
        }}
        slotProps={{
          list: {
            'aria-labelledby': 'edit-journey-actions'
          }
        }}
      >
        {!mdUp &&
          (onJourneyDetailsClick != null ? (
            <Button
              onClick={handleJourneyDetailsClick}
              color="secondary"
              aria-label={t('Click to edit')}
            >
              <JourneyDetails showAiEditingBadge />
            </Button>
          ) : (
            <JourneyDetails />
          ))}
        <DetailsItem variant="menu-item" onClose={handleCloseMenu} />
        {!mdUp && <Divider data-testid="details-menu-divider" />}
        {isTemplate && !isLocalTemplate && (
          <TemplateSettingsItem variant="menu-item" onClose={handleCloseMenu} />
        )}
        {!isLocalTemplate && (
          <AccessItem variant="menu-item" onClose={handleCloseMenu} />
        )}
        {!mdUp && !isTemplate && (
          <AnalyticsItem variant="menu-item" journeyId={journey?.id} />
        )}
        {!sharedWithMeTeam && !isTemplate && (
          <>
            <CreateTemplateItem variant="menu-item" globalPublish={false} />
            {isPublisher === true && (
              <CreateTemplateItem variant="menu-item" globalPublish={true} />
            )}
          </>
        )}
        {!mdUp && (
          <>
            <StrategyItem variant="menu-item" closeMenu={handleCloseMenu} />
            <ShareItem
              variant="menu-item"
              journey={journey}
              handleCloseMenu={handleCloseMenu}
            />
          </>
        )}
        {journey != null && mdUp && <Divider data-testid="menu-divider" />}
        {journey != null && (!isTemplate || isPublisher === true) && (
          <CopyLinkItem variant="menu-item" onClose={handleCloseMenu} />
        )}
        {!mdUp && (
          <>
            <Divider data-testid="helpscout-menu-divider" />
            <HelpScoutBeacon
              variant="menuItem"
              userInfo={{
                name: user?.displayName ?? '',
                email: user?.email ?? ''
              }}
              handleClick={handleCloseMenu}
            />
          </>
        )}
      </MuiMenu>
    </>
  )
}

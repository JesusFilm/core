import { gql } from '@apollo/client'
import { useApolloClient, useMutation } from '@apollo/client/react'
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Skeleton from '@mui/material/Skeleton'
import Stack from '@mui/material/Stack'
import { Theme } from '@mui/material/styles'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import NextLink from 'next/link'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react'

import {
  openBeacon,
  setBeaconPageViewed,
  setBeaconRoute
} from '@core/journeys/ui/beaconHooks'
import {
  ActiveContent,
  ActiveSlide,
  useEditor
} from '@core/journeys/ui/EditorProvider'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { useRouteChangeState } from '@core/journeys/ui/useRouteChangeState'
import { useFlags } from '@core/shared/ui/FlagsProvider'
import GridEmptyIcon from '@core/shared/ui/icons/GridEmpty'

import { GetPlausibleJourneyFlowViewed } from '../../../../__generated__/GetPlausibleJourneyFlowViewed'
import {
  UpdatePlausibleJourneyFlowViewed,
  UpdatePlausibleJourneyFlowViewedVariables
} from '../../../../__generated__/UpdatePlausibleJourneyFlowViewed'
import logo from '../../../../public/taskbar-icon.svg'
import { User } from '../../../libs/auth'
import { getIsLocalTemplate } from '../../../libs/getIsLocalTemplate'
import { HelpScoutBeacon } from '../../HelpScoutBeacon'
import { NotificationPopover } from '../../NotificationPopover'
import { EDIT_TOOLBAR_HEIGHT } from '../constants'

import { Items } from './Items'
import { CommandRedoItem } from './Items/CommandRedoItem'
import { CommandUndoItem } from './Items/CommandUndoItem'
import { PreviewItem } from './Items/PreviewItem'
import { JourneyDetails } from './JourneyDetails'
import { Menu } from './Menu'
import { PublishButton } from './PublishButton'
import { RefreshJourney } from './RefreshJourney'

const JourneyDetailsDialog = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Editor/Toolbar/JourneyDetails/JourneyDetailsDialog" */ './JourneyDetails/JourneyDetailsDialog/JourneyDetailsDialog'
    ).then((mod) => mod.JourneyDetailsDialog),
  { ssr: false }
)

const LocalTemplateDetailsDialog = dynamic(
  async () =>
    await import(
      /* webpackChunkName: "Editor/Toolbar/JourneyDetails/LocalTemplateDetailsDialog" */ './JourneyDetails/LocalTemplateDetailsDialog'
    ).then((mod) => mod.LocalTemplateDetailsDialog),
  { ssr: false }
)

interface ToolbarProps {
  user?: User | null
  onRefresh?: () => Promise<void>
  onRefreshingChange?: (refreshing: boolean) => void
}

export const GET_PLAUSIBLE_JOURNEY_FLOW_VIEWED = gql`
  query GetPlausibleJourneyFlowViewed {
    getJourneyProfile {
      id
      plausibleJourneyFlowViewed
    }
  }
`

export const UPDATE_PLAUSIBLE_JOURNEY_FLOW_VIEWED = gql`
  mutation UpdatePlausibleJourneyFlowViewed(
    $input: JourneyProfileUpdateInput!
  ) {
    journeyProfileUpdate(input: $input) {
      id
      plausibleJourneyFlowViewed
    }
  }
`

export function Toolbar({
  user,
  onRefresh,
  onRefreshingChange
}: ToolbarProps): ReactElement {
  const router = useRouter()
  const { t } = useTranslation('apps-journeys-admin')
  const { journey } = useJourney()
  const {
    state: { showAnalytics },
    dispatch
  } = useEditor()
  const { editorAnalytics } = useFlags()
  const smUp = useMediaQuery((theme: Theme) => theme.breakpoints.up('sm'))
  const isNavigating = useRouteChangeState()

  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [dialogOpen, setDialogOpen] = useState<boolean | null>(null)

  const helpScoutRef = useRef(null)
  const menuRef = useRef(null)
  const client = useApolloClient()

  const [updatePlausibleJourneyFlowViewed] = useMutation<
    UpdatePlausibleJourneyFlowViewed,
    UpdatePlausibleJourneyFlowViewedVariables
  >(UPDATE_PLAUSIBLE_JOURNEY_FLOW_VIEWED)

  const fetchPlausibleData = useCallback(async () => {
    const { data } = await client.query<GetPlausibleJourneyFlowViewed>({
      query: GET_PLAUSIBLE_JOURNEY_FLOW_VIEWED
    })
    if (showAnalytics === true) {
      setBeaconRoute('/ask/')
      if (smUp) {
        setAnchorEl(helpScoutRef.current)
      } else {
        setAnchorEl(menuRef.current)
      }
      if (data?.getJourneyProfile?.plausibleJourneyFlowViewed === true) {
        setAnchorEl(null)
      }
    }
  }, [client, showAnalytics, smUp])

  useEffect(() => {
    if (showAnalytics === true) {
      void fetchPlausibleData()
    }
  }, [showAnalytics, smUp, setAnchorEl, fetchPlausibleData])

  function setRoute(param: string): void {
    void router.push({ query: { ...router.query, param } }, undefined, {
      shallow: true
    })
    router.events.on('routeChangeComplete', () => {
      setBeaconPageViewed(param)
    })
  }

  function handleSocialImageClick(): void {
    dispatch({
      type: 'SetActiveSlideAction',
      activeSlide: ActiveSlide.Content
    })
    dispatch({
      type: 'SetActiveContentAction',
      activeContent: ActiveContent.Social
    })
  }

  const isLocalTemplate = getIsLocalTemplate(journey)

  function handleDialogOpen(): void {
    setRoute(isLocalTemplate ? 'templateDetails' : 'journeyDetails')
    setDialogOpen(true)
  }

  function handleDialogClose(): void {
    setDialogOpen(false)
  }

  // Local templates → templates tab; everything else (regular journeys AND
  // global templates) → journeys tab. Predicate preserved from PR #8510
  // (commit 60c1aa36a) — global templates intentionally fall through.
  const homeHref = isLocalTemplate ? '/?type=templates' : '/?type=journeys'

  return (
    <Stack
      data-testid="Toolbar"
      direction="row"
      spacing={{ xs: 2, sm: 4 }}
      sx={{
        alignItems: 'center',
        height: EDIT_TOOLBAR_HEIGHT,
        backgroundColor: 'background.paper',
        px: { xs: 2, sm: 5 },
        flexShrink: 0
      }}
    >
      <Tooltip title={t('Back to Home')} placement="bottom" arrow>
        <IconButton
          component={NextLink}
          href={homeHref}
          data-testid="NextStepsLogo"
          disableRipple
          sx={{ p: '10px', ':active': { filter: 'brightness(0.85)' } }}
        >
          <Image
            src={logo}
            alt="Next Steps"
            height={32}
            width={45}
            style={{
              maxWidth: '100%',
              height: 'auto'
            }}
          />
        </IconButton>
      </Tooltip>
      <Stack
        direction="row"
        data-testid="CommandUndoRedo"
        sx={{
          gap: 2,
          mr: 1
        }}
      >
        <CommandUndoItem variant="icon-button" />
        <CommandRedoItem variant="icon-button" />
      </Stack>
      <Stack
        direction="row"
        data-testid="JourneyDetails"
        sx={{
          gap: 2,
          minWidth: 0,
          display: { xs: 'none', md: 'inline-flex' }
        }}
      >
        <Tooltip
          title={t('Social Image')}
          arrow
          slotProps={{
            popper: {
              modifiers: [
                {
                  name: 'offset',
                  options: {
                    offset: [0, -11]
                  }
                }
              ]
            }
          }}
        >
          <Button
            onClick={handleSocialImageClick}
            data-testid="ToolbarSocialImage"
            style={{ backgroundColor: 'transparent', minWidth: 'auto' }}
            disableRipple
            sx={{ px: 0 }}
          >
            <Box
              sx={{
                bgcolor: (theme) => theme.palette.background.default,
                borderRadius: '4px',
                width: 50,
                height: 50,
                justifyContent: 'center',
                alignItems: 'center',
                display: { xs: 'none', sm: 'flex' },
                overflow: 'hidden'
              }}
            >
              {journey?.primaryImageBlock?.src == null ? (
                <GridEmptyIcon color="secondary" />
              ) : (
                <Box
                  sx={{
                    width: 50,
                    height: 50,
                    position: 'relative'
                  }}
                >
                  <Image
                    src={journey.primaryImageBlock.src}
                    alt={journey.primaryImageBlock.alt}
                    fill
                    sizes="50px"
                    style={{
                      borderRadius: '4px',
                      objectFit: 'cover'
                    }}
                  />
                </Box>
              )}
            </Box>
          </Button>
        </Tooltip>
        {journey != null ? (
          <Stack
            sx={{
              flexGrow: 1,
              flexShrink: 1,
              minWidth: 0
            }}
          >
            <Box
              sx={{
                flexShrink: 1,
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis'
              }}
            >
              <Tooltip
                title={t('Click to edit')}
                placement="bottom"
                arrow
                slotProps={{
                  popper: {
                    modifiers: [
                      {
                        name: 'offset',
                        options: {
                          offset:
                            journey.description === '' ? [0, 2] : [0, -10.3]
                        }
                      }
                    ]
                  }
                }}
              >
                <Button
                  variant="text"
                  onClick={handleDialogOpen}
                  color="secondary"
                  sx={{
                    maxWidth: 'auto',
                    display: 'block',
                    textAlign: 'left',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis',
                    borderRadius: '8px',
                    flexShrink: 1,
                    width: '100%'
                  }}
                >
                  <JourneyDetails />
                </Button>
              </Tooltip>
            </Box>
            {dialogOpen != null &&
              (isLocalTemplate ? (
                <LocalTemplateDetailsDialog
                  open={dialogOpen}
                  onClose={handleDialogClose}
                />
              ) : (
                <JourneyDetailsDialog
                  open={dialogOpen}
                  onClose={handleDialogClose}
                />
              ))}
          </Stack>
        ) : (
          <Stack
            sx={{
              flexGrow: 1
            }}
          >
            <Typography
              variant="subtitle1"
              sx={{ display: { xs: 'none', md: 'block' } }}
            >
              <Skeleton width="40%" />
            </Typography>
            <Typography
              variant="caption"
              sx={{ display: { xs: 'none', md: 'block' } }}
            >
              <Skeleton width="80%" />
            </Typography>
          </Stack>
        )}
      </Stack>
      <Stack
        sx={{
          flexDirection: 'row',
          gap: 2,
          flexGrow: 1,
          justifyContent: 'flex-end',
          alignItems: 'center'
        }}
      >
        <Items />
        {onRefresh != null && onRefreshingChange != null && (
          <RefreshJourney
            onRefresh={onRefresh}
            onRefreshingChange={onRefreshingChange}
          />
        )}
        <PreviewItem variant="icon-button" />
        <PublishButton />
        <Box ref={menuRef}>
          <Menu user={user} />
        </Box>
        <Box
          ref={helpScoutRef}
          sx={{
            display: { xs: 'none', md: 'block' }
          }}
        >
          <HelpScoutBeacon
            userInfo={{
              name: user?.displayName ?? '',
              email: user?.email ?? ''
            }}
          />
        </Box>
      </Stack>
      {editorAnalytics && (
        <NotificationPopover
          title={t('New Feature Feedback')}
          description={t(
            'We are collecting feedback on the new analytics feature. Please take a moment to share your thoughts.'
          )}
          open={Boolean(anchorEl)}
          currentRef={anchorEl}
          pointerPosition={smUp ? '92%' : '94%'}
          handleClose={() => {
            void updatePlausibleJourneyFlowViewed({
              variables: { input: { plausibleJourneyFlowViewed: true } }
            })
            setAnchorEl(null)
          }}
          popoverAction={{
            label: t('Feedback'),
            handleClick: () => {
              openBeacon()
            }
          }}
        />
      )}
    </Stack>
  )
}

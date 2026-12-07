import FormControlLabel from '@mui/material/FormControlLabel'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { parseISO, startOfToday } from 'date-fns'
import { useTranslation } from 'next-i18next/pages'
import { enqueueSnackbar } from 'notistack'
import { ReactElement, useMemo, useState } from 'react'

import { useEditor } from '@core/journeys/ui/EditorProvider'
import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { useJourneyAnalyticsQuery } from '@core/journeys/ui/useJourneyAnalyticsQuery'

import { DateRangePicker } from '../../../../JourneyVisitorsList/FilterDrawer/ExportDialog/DateRangePicker'

import { AnalyticsOverlayDateRangeSelect } from './AnalyticsOverlayDateRangeSelect'
import { buildPlausibleDateRange } from './buildPlausibleDateRange'
import {
  DateRangePresetId,
  buildPresetDateRange,
  earliestStatsCollected
} from './buildPresetDateRange'
import { getJourneyStartDate } from './getJourneyStartDate'

const earliestStatsDate = parseISO(earliestStatsCollected)

export function AnalyticsOverlaySwitch(): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { journey } = useJourney()
  const {
    state: { showAnalytics },
    dispatch
  } = useEditor()

  const today = useMemo(() => startOfToday(), [])
  const minSelectableDate = useMemo(() => {
    const journeyStart = getJourneyStartDate(journey?.createdAt ?? null)
    if (journeyStart == null) return earliestStatsDate
    return journeyStart > earliestStatsDate ? journeyStart : earliestStatsDate
  }, [journey?.createdAt])

  const [startDate, setStartDate] = useState<Date | null>(minSelectableDate)
  const [endDate, setEndDate] = useState<Date | null>(today)
  const [selectedPreset, setSelectedPreset] =
    useState<DateRangePresetId>('allTime')

  const analyticsEnabled = showAnalytics === true

  const isDateRangeValid =
    startDate != null && endDate != null && startDate <= endDate

  const formattedDateRange = buildPlausibleDateRange(
    startDate,
    endDate,
    earliestStatsCollected,
    today
  )

  useJourneyAnalyticsQuery({
    variables: {
      id: journey?.id ?? '',
      period: 'custom',
      date: formattedDateRange
    },
    skip: journey?.id == null || !analyticsEnabled || isDateRangeValid !== true,
    onCompleted: (analytics) => {
      dispatch({
        type: 'SetAnalyticsAction',
        analytics
      })
    },
    onError: (_) => {
      enqueueSnackbar(t('Error fetching analytics'), {
        variant: 'error',
        preventDuplicate: true
      })
    }
  })

  function handlePresetChange(preset: DateRangePresetId): void {
    setSelectedPreset(preset)

    if (preset !== 'customRange') {
      const { startDate: newStartDate, endDate: newEndDate } =
        buildPresetDateRange(preset, minSelectableDate)
      setStartDate(newStartDate)
      setEndDate(newEndDate)
    }
  }

  function handleSwitchAnalytics(): void {
    dispatch({
      type: 'SetShowAnalyticsAction',
      showAnalytics: showAnalytics !== true
    })
  }

  return (
    <Stack
      direction="column"
      spacing={2}
      sx={{
        alignItems: 'flex-start'
      }}
    >
      <Stack
        direction="row"
        sx={{
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 2
        }}
      >
        <FormControlLabel
          control={
            <Switch
              checked={analyticsEnabled}
              onChange={handleSwitchAnalytics}
            />
          }
          label={
            <Typography variant="subtitle2">
              {t('Analytics Overlay')}
            </Typography>
          }
          labelPlacement="start"
        />
        {analyticsEnabled && (
          <AnalyticsOverlayDateRangeSelect
            value={selectedPreset}
            onChange={handlePresetChange}
          />
        )}
      </Stack>
      {analyticsEnabled && selectedPreset === 'customRange' && (
        <DateRangePicker
          startDate={startDate}
          endDate={endDate}
          onStartDateChange={setStartDate}
          onEndDateChange={setEndDate}
          minDate={minSelectableDate}
          maxDate={today}
        />
      )}
    </Stack>
  )
}

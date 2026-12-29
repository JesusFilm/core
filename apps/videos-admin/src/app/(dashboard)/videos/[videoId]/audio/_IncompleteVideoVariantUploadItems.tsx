'use client'

import AddIcon from '@mui/icons-material/Add'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import ReplayIcon from '@mui/icons-material/Replay'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Chip from '@mui/material/Chip'
import Collapse from '@mui/material/Collapse'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import ListItem from '@mui/material/ListItem'
import Stack from '@mui/material/Stack'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { useSnackbar } from 'notistack'
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useState
} from 'react'

import { Dialog } from '@core/shared/ui/Dialog'

type VideoVariantUploadStatus =
  | 'created'
  | 'r2Prepared'
  | 'r2Uploaded'
  | 'muxCreated'
  | 'muxReady'
  | 'variantCreated'
  | 'failed'

export interface VideoVariantUploadRow {
  id: string
  source: string
  sourceKey?: string | null
  status: VideoVariantUploadStatus
  videoId: string
  languageId: string
  language?: {
    id: string
    name?: Array<{ value?: string | null }> | null
  } | null
  edition: string
  originalFilename?: string | null
  contentType?: string | null
  contentLength?: string | number | null
  errorMessage?: string | null
  r2AssetId?: string | null
  muxVideoId?: string | null
  muxNonStandardInputDetectedAt?: string | null
  videoVariantId?: string | null
  updatedAt?: string | null
  createdAt?: string | null
  clearableAt?: string | null
}

export const incompleteUploadStatuses: VideoVariantUploadStatus[] = [
  'created',
  'r2Prepared',
  'r2Uploaded',
  'muxCreated',
  'muxReady',
  'failed'
]

const STANDARD_MUX_PROCESSING_STALE_MS = 30 * 60 * 1000
const NON_STANDARD_MUX_PROCESSING_STALE_MS = 2 * 60 * 60 * 1000

interface IncompleteUploadDisplayState {
  label: string
  color: 'error' | 'info' | 'warning'
  message: string | null
  processingDurationLabel: string | null
  action: 'addAgain' | 'resume' | null
  actionLabel: string | null
}

interface IncompleteVideoVariantUploadItemsProps {
  outstandingUploads: VideoVariantUploadRow[]
  supersededUploads: VideoVariantUploadRow[]
  resumingUploadId: string | null
  isResumeRequestInFlight: boolean
  clearingUploadId: string | null
  onAddAudioLanguage: () => void
  onResumeUpload: (uploadId: string) => void
  onClearUpload: (uploadId: string, discardCompletedFile: boolean) => void
}

interface SupersededUploadGroup {
  key: string
  attempts: VideoVariantUploadRow[]
}

function groupSupersededUploads(
  uploads: VideoVariantUploadRow[]
): SupersededUploadGroup[] {
  const groups = new Map<string, SupersededUploadGroup>()

  for (const upload of uploads) {
    const key = `${upload.languageId}::${upload.edition}`
    const group = groups.get(key)
    if (group != null) {
      group.attempts.push(upload)
      continue
    }
    groups.set(key, { key, attempts: [upload] })
  }

  return Array.from(groups.values()).map((group) => ({
    ...group,
    attempts: [...group.attempts].sort((a, b) => {
      const aTime = a.createdAt != null ? Date.parse(a.createdAt) : 0
      const bTime = b.createdAt != null ? Date.parse(b.createdAt) : 0
      return bTime - aTime
    })
  }))
}

function getUploadTimestampLabel(upload: VideoVariantUploadRow): string {
  if (upload.createdAt == null) return 'Unknown time'
  const createdAtMs = Date.parse(upload.createdAt)
  if (!Number.isFinite(createdAtMs)) return 'Unknown time'
  return new Date(createdAtMs).toLocaleString()
}

function getMuxProcessingStaleMs(upload: VideoVariantUploadRow): number {
  return upload.muxNonStandardInputDetectedAt == null
    ? STANDARD_MUX_PROCESSING_STALE_MS
    : NON_STANDARD_MUX_PROCESSING_STALE_MS
}

function getMuxProcessingStaleMessage(upload: VideoVariantUploadRow): string {
  const staleHours = getMuxProcessingStaleMs(upload) / (60 * 60 * 1000)

  if (staleHours >= 1) {
    return `Processing has not updated in over ${staleHours} hours. Retry processing.`
  }

  const staleMinutes = getMuxProcessingStaleMs(upload) / (60 * 1000)
  return `Processing has not updated in over ${staleMinutes} minutes. Retry processing.`
}

function formatElapsedProcessingTime(elapsedMs: number): string {
  const elapsedMinutes = Math.floor(elapsedMs / (60 * 1000))

  if (elapsedMinutes < 1) return 'less than 1 minute'

  const hours = Math.floor(elapsedMinutes / 60)
  const minutes = elapsedMinutes % 60

  if (hours < 1) {
    return `${elapsedMinutes} minute${elapsedMinutes === 1 ? '' : 's'}`
  }

  const hourLabel = `${hours} hour${hours === 1 ? '' : 's'}`
  if (minutes === 0) return hourLabel

  return `${hourLabel} ${minutes} minute${minutes === 1 ? '' : 's'}`
}

function getMuxProcessingDurationLabel(
  upload: VideoVariantUploadRow
): string | null {
  if (upload.status !== 'muxCreated' || upload.updatedAt == null) return null

  const updatedAtMs = Date.parse(upload.updatedAt)
  if (!Number.isFinite(updatedAtMs)) return null

  const elapsedMs = Math.max(0, Date.now() - updatedAtMs)
  return `Processing for ${formatElapsedProcessingTime(elapsedMs)}`
}

function isStaleMuxProcessing(upload: VideoVariantUploadRow): boolean {
  if (upload.status !== 'muxCreated' || upload.updatedAt == null) return false

  const updatedAtMs = Date.parse(upload.updatedAt)
  if (!Number.isFinite(updatedAtMs)) return false

  return Date.now() - updatedAtMs > getMuxProcessingStaleMs(upload)
}

function getUploadLanguageLabel(upload: VideoVariantUploadRow): string {
  return (
    upload.language?.name?.[0]?.value?.trim() || `Language ${upload.languageId}`
  )
}

const coreUploadDebugLabels = new Set([
  'Upload ID',
  'Status',
  'Video ID',
  'Language ID',
  'Edition',
  'Source',
  'Created at',
  'Updated at'
])

function formatUploadDebugValue(value: unknown): string {
  if (value == null || value === '') return 'none'
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return value.toString()
  }

  return JSON.stringify(value)
}

function getUploadDebugFields(upload: VideoVariantUploadRow): Array<{
  label: string
  value: string
  isEmpty: boolean
}> {
  return [
    ['Upload ID', upload.id],
    ['Status', upload.status],
    ['Video ID', upload.videoId],
    ['Language ID', upload.languageId],
    ['Edition', upload.edition],
    ['Source', upload.source],
    ['Source key', upload.sourceKey],
    ['Original filename', upload.originalFilename],
    ['Content type', upload.contentType],
    ['Content length', upload.contentLength],
    ['R2 asset ID', upload.r2AssetId],
    ['Mux video ID', upload.muxVideoId],
    ['Video variant ID', upload.videoVariantId],
    [
      'Mux non-standard input detected at',
      upload.muxNonStandardInputDetectedAt
    ],
    ['Created at', upload.createdAt],
    ['Updated at', upload.updatedAt],
    ['Error message', upload.errorMessage]
  ].map(([label, rawValue]) => ({
    label: String(label),
    value: formatUploadDebugValue(rawValue),
    isEmpty: rawValue == null || rawValue === ''
  }))
}

function getUploadDebugText(upload: VideoVariantUploadRow): string {
  return getUploadDebugFields(upload)
    .map(({ label, value }) => `${label}: ${value}`)
    .join('\n')
}

function getUploadDebugTooltip(upload: VideoVariantUploadRow) {
  return (
    <Box sx={{ maxWidth: 420 }}>
      {getUploadDebugFields(upload)
        .filter(
          ({ label, isEmpty }) => !isEmpty || coreUploadDebugLabels.has(label)
        )
        .map(({ label, value }) => (
          <Typography
            key={label}
            variant="caption"
            component="div"
            sx={{ lineHeight: 1.4 }}
          >
            <Box component="span" sx={{ fontWeight: 600 }}>
              {label}:
            </Box>{' '}
            {value}
          </Typography>
        ))}
    </Box>
  )
}

function getIncompleteUploadDisplayState(
  upload: VideoVariantUploadRow
): IncompleteUploadDisplayState {
  switch (upload.status) {
    case 'created':
    case 'r2Prepared':
      return {
        label: 'Upload not complete',
        color: 'warning',
        message:
          'This upload cannot be resumed because the browser did not finish sending the file to R2. Start a new upload for this audio language.',
        processingDurationLabel: null,
        action: 'addAgain',
        actionLabel: 'Add again'
      }
    case 'r2Uploaded':
      return {
        label: 'Ready to process',
        color: 'warning',
        message:
          'The file uploaded successfully. Start processing to continue.',
        processingDurationLabel: null,
        action: 'resume',
        actionLabel: 'Start processing'
      }
    case 'muxCreated':
      if (isStaleMuxProcessing(upload)) {
        return {
          label: 'Stale',
          color: 'warning',
          message: getMuxProcessingStaleMessage(upload),
          processingDurationLabel: null,
          action: 'resume',
          actionLabel: 'Retry'
        }
      }

      return {
        label: 'Processing',
        color: 'info',
        message: 'Mux is processing this upload. No action needed.',
        processingDurationLabel: getMuxProcessingDurationLabel(upload),
        action: null,
        actionLabel: null
      }
    case 'muxReady':
      return {
        label: 'Ready to finalize',
        color: 'info',
        message: 'Mux is ready. Finalize this audio language.',
        processingDurationLabel: null,
        action: 'resume',
        actionLabel: 'Finalize'
      }
    case 'failed':
      return {
        label: 'Failed',
        color: 'error',
        message: null,
        processingDurationLabel: null,
        action: 'resume',
        actionLabel: 'Retry'
      }
    case 'variantCreated':
      return {
        label: 'Complete',
        color: 'info',
        message: null,
        processingDurationLabel: null,
        action: null,
        actionLabel: null
      }
  }
}

function getClearableAtMs(upload: VideoVariantUploadRow): number | null {
  if (upload.clearableAt == null) return null
  if (upload.status === 'muxCreated' && !isStaleMuxProcessing(upload))
    return null

  return Date.parse(upload.clearableAt)
}

function mayHoldFinishableFile(upload: VideoVariantUploadRow): boolean {
  return (
    upload.status === 'r2Uploaded' ||
    upload.status === 'muxCreated' ||
    upload.status === 'muxReady'
  )
}

// Superseded rows are not polled, so nothing else re-renders when a wait ends.
function useRenderAt(timeMs: number | null): void {
  const [, setRenderedAt] = useState(0)

  useEffect(() => {
    if (timeMs == null) return

    const delayMs = timeMs - Date.now()
    // setTimeout fires immediately for delays beyond a signed 32-bit integer.
    if (delayMs <= 0 || delayMs > 2 ** 31 - 1) return

    const timeout = setTimeout(() => setRenderedAt(timeMs), delayMs)
    return () => clearTimeout(timeout)
  }, [timeMs])
}

interface ClearUploadActionProps {
  upload: VideoVariantUploadRow
  disabled: boolean
  isClearing: boolean
  onClear: (upload: VideoVariantUploadRow) => void
}

function ClearUploadAction({
  upload,
  disabled,
  isClearing,
  onClear
}: ClearUploadActionProps): ReactElement | null {
  const clearableAtMs = getClearableAtMs(upload)
  useRenderAt(clearableAtMs)
  if (clearableAtMs == null) return null

  const isWaiting = clearableAtMs > Date.now()

  return (
    <Stack sx={{ alignItems: 'flex-end' }}>
      <Button
        size="small"
        color="inherit"
        disabled={disabled || isWaiting}
        onClick={() => onClear(upload)}
      >
        {isClearing ? 'Clearing...' : 'Clear'}
      </Button>
      {isWaiting && (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          Can be cleared after {new Date(clearableAtMs).toLocaleString()}
        </Typography>
      )}
    </Stack>
  )
}

interface ClearUploadDialogProps {
  upload: VideoVariantUploadRow
  onClose: () => void
  onConfirm: (discardCompletedFile: boolean) => void
}

function ClearUploadDialog({
  upload,
  onClose,
  onConfirm
}: ClearUploadDialogProps): ReactElement {
  const [isDiscardAcknowledged, setIsDiscardAcknowledged] = useState(false)
  const requiresAcknowledgement = mayHoldFinishableFile(upload)

  return (
    <Dialog
      open
      onClose={onClose}
      dialogTitle={{ title: 'Clear upload', closeButton: true }}
      dialogActionChildren={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            disabled={requiresAcknowledgement && !isDiscardAcknowledged}
            onClick={() => onConfirm(requiresAcknowledgement)}
          >
            Clear
          </Button>
        </>
      }
    >
      <Typography variant="body2">
        Remove the {getUploadLanguageLabel(upload)} upload of{' '}
        {upload.originalFilename ?? 'an unknown file'} from this list for
        everyone? Published audio languages are not affected.
        {upload.status === 'failed' &&
          ' You will no longer be able to retry it.'}
      </Typography>
      {requiresAcknowledgement && (
        <>
          <Typography variant="body2" sx={{ color: 'error.main', mt: 2 }}>
            This file uploaded successfully and may still be finished. Once
            cleared, you would have to upload it again.
          </Typography>
          <FormControlLabel
            label="Discard this uploaded file"
            control={
              <Checkbox
                checked={isDiscardAcknowledged}
                onChange={(event) =>
                  setIsDiscardAcknowledged(event.target.checked)
                }
              />
            }
          />
        </>
      )}
    </Dialog>
  )
}

interface SupersededUploadGroupItemProps {
  group: SupersededUploadGroup
  clearingUploadId: string | null
  onCopyDetails: (upload: VideoVariantUploadRow) => void
  onClear: (upload: VideoVariantUploadRow) => void
}

function SupersededUploadGroupItem({
  group,
  clearingUploadId,
  onCopyDetails,
  onClear
}: SupersededUploadGroupItemProps): ReactElement {
  const [expanded, setExpanded] = useState(false)
  const languageLabel = getUploadLanguageLabel(group.attempts[0])
  const attemptCount = group.attempts.length

  return (
    <ListItem
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        backgroundColor: 'background.default',
        borderRadius: 1,
        p: 1,
        mb: 1,
        display: 'block'
      }}
    >
      <Box
        component="button"
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-label={`${languageLabel} previous attempts`}
        sx={{
          all: 'unset',
          display: 'flex',
          width: '100%',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
          minHeight: 40
        }}
      >
        <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>
          <Typography
            variant="body2"
            sx={{ fontWeight: 600, color: 'text.secondary' }}
          >
            {languageLabel}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
            {attemptCount} previous attempt{attemptCount === 1 ? '' : 's'}
          </Typography>
        </Stack>
        {expanded ? (
          <ExpandLessIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        ) : (
          <ExpandMoreIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        )}
      </Box>
      <Collapse in={expanded} unmountOnExit sx={{ width: '100%' }}>
        <Stack sx={{ mt: 1, gap: 1 }}>
          {group.attempts.map((upload) => {
            const displayState = getIncompleteUploadDisplayState(upload)

            return (
              <Box
                key={upload.id}
                sx={{
                  border: '1px solid',
                  borderColor: 'divider',
                  borderRadius: 1,
                  p: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Stack
                    direction="row"
                    sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <Chip
                      size="small"
                      variant="outlined"
                      label={displayState.label}
                      color="default"
                    />
                    <Typography
                      variant="caption"
                      sx={{ color: 'text.secondary' }}
                    >
                      {getUploadTimestampLabel(upload)}
                    </Typography>
                  </Stack>
                  <Typography
                    variant="caption"
                    sx={{ color: 'text.secondary', display: 'block' }}
                  >
                    {upload.originalFilename ?? 'Unknown file'}
                  </Typography>
                  {upload.errorMessage != null && (
                    <Typography
                      variant="caption"
                      sx={{ color: 'text.secondary', display: 'block' }}
                    >
                      {upload.errorMessage}
                    </Typography>
                  )}
                </Box>
                <Stack direction="row" sx={{ gap: 0.5, alignItems: 'center' }}>
                  <Tooltip title="Copy upload details" arrow>
                    <IconButton
                      size="small"
                      aria-label="copy upload details"
                      onClick={() => onCopyDetails(upload)}
                    >
                      <ContentCopyIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <ClearUploadAction
                    upload={upload}
                    disabled={clearingUploadId != null}
                    isClearing={clearingUploadId === upload.id}
                    onClear={onClear}
                  />
                </Stack>
              </Box>
            )
          })}
        </Stack>
      </Collapse>
    </ListItem>
  )
}

export function IncompleteVideoVariantUploadItems({
  outstandingUploads,
  supersededUploads,
  resumingUploadId,
  isResumeRequestInFlight,
  clearingUploadId,
  onAddAudioLanguage,
  onResumeUpload,
  onClearUpload
}: IncompleteVideoVariantUploadItemsProps) {
  const { enqueueSnackbar } = useSnackbar()
  const [uploadToClear, setUploadToClear] =
    useState<VideoVariantUploadRow | null>(null)

  const handleCopyUploadDetails = useCallback(
    async (upload: VideoVariantUploadRow) => {
      try {
        await navigator.clipboard.writeText(getUploadDebugText(upload))
        enqueueSnackbar('Copied upload details', { variant: 'success' })
      } catch {
        enqueueSnackbar('Could not copy upload details', { variant: 'error' })
      }
    },
    [enqueueSnackbar]
  )

  const supersededGroups = useMemo(
    () => groupSupersededUploads(supersededUploads),
    [supersededUploads]
  )

  const outstandingItems = outstandingUploads.map((upload) => {
    const isResuming = resumingUploadId === upload.id
    const displayState = getIncompleteUploadDisplayState(upload)

    return (
      <ListItem
        key={upload.id}
        sx={{
          border: '1px solid',
          borderColor: 'warning.light',
          backgroundColor: 'background.default',
          borderRadius: 1,
          p: 1,
          mb: 1,
          minHeight: 66,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Stack
            direction="row"
            sx={{
              gap: 1,
              alignItems: 'center',
              flexWrap: 'wrap'
            }}
          >
            <Typography
              variant="body2"
              sx={{
                fontWeight: 600
              }}
            >
              {getUploadLanguageLabel(upload)}
            </Typography>
            <Chip
              size="small"
              label={displayState.label}
              color={displayState.color}
            />
          </Stack>
          <Typography
            variant="caption"
            sx={{
              color: 'text.secondary'
            }}
          >
            {upload.language?.name?.[0]?.value != null
              ? `${upload.languageId} • `
              : ''}
            {upload.edition} • {upload.source}
            {upload.originalFilename != null
              ? ` • ${upload.originalFilename}`
              : ''}
          </Typography>
          {displayState.message != null && (
            <Typography
              variant="caption"
              sx={{
                color: 'text.secondary',
                display: 'block'
              }}
            >
              {displayState.message}
            </Typography>
          )}
          {displayState.processingDurationLabel != null && (
            <Typography
              variant="caption"
              sx={{
                color: 'text.secondary',
                display: 'block'
              }}
            >
              {displayState.processingDurationLabel}
            </Typography>
          )}
          {upload.errorMessage != null && (
            <Typography
              variant="caption"
              sx={{
                color: 'error.main',
                display: 'block'
              }}
            >
              {upload.errorMessage}
            </Typography>
          )}
        </Box>
        <Stack
          direction="row"
          sx={{
            gap: 0.5,
            alignItems: 'center',
            ml: 1
          }}
        >
          <Tooltip title={getUploadDebugTooltip(upload)} placement="left" arrow>
            <IconButton size="small" aria-label="view upload details">
              <InfoOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="Copy upload details" arrow>
            <IconButton
              size="small"
              aria-label="copy upload details"
              onClick={() => void handleCopyUploadDetails(upload)}
            >
              <ContentCopyIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          {displayState.action != null && displayState.actionLabel != null && (
            <Button
              size="small"
              variant="outlined"
              startIcon={
                isResuming ? undefined : displayState.action === 'addAgain' ? (
                  <AddIcon />
                ) : (
                  <ReplayIcon />
                )
              }
              disabled={
                resumingUploadId != null ||
                isResumeRequestInFlight ||
                clearingUploadId === upload.id
              }
              onClick={() => {
                if (displayState.action === 'addAgain') {
                  onAddAudioLanguage()
                  return
                }

                onResumeUpload(upload.id)
              }}
            >
              {isResuming ? 'Working...' : displayState.actionLabel}
            </Button>
          )}
          <ClearUploadAction
            upload={upload}
            disabled={
              clearingUploadId != null || isResuming || isResumeRequestInFlight
            }
            isClearing={clearingUploadId === upload.id}
            onClear={setUploadToClear}
          />
        </Stack>
      </ListItem>
    )
  })

  return (
    <>
      {outstandingItems}
      {supersededGroups.map((group) => (
        <SupersededUploadGroupItem
          key={group.key}
          group={group}
          clearingUploadId={clearingUploadId}
          onCopyDetails={(upload) => void handleCopyUploadDetails(upload)}
          onClear={setUploadToClear}
        />
      ))}
      {uploadToClear != null && (
        <ClearUploadDialog
          upload={uploadToClear}
          onClose={() => setUploadToClear(null)}
          onConfirm={(discardCompletedFile) => {
            setUploadToClear(null)
            onClearUpload(uploadToClear.id, discardCompletedFile)
          }}
        />
      )}
    </>
  )
}

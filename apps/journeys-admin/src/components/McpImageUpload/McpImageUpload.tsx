import { Sha256 } from '@aws-crypto/sha256-js'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import LinearProgress from '@mui/material/LinearProgress'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { UpChunk } from '@mux/upchunk'
import { useTranslation } from 'next-i18next/pages'
import {
  type ChangeEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'

import {
  type MediaJobState,
  imageByteLimit,
  videoByteLimit
} from '@core/yoga/mcp/mediaJobContract'

import { useAuth } from '../../libs/auth'

interface UploadStatus {
  jobId: string
  journeyId: string
  clientId: string
  mediaKind: string
  state: MediaJobState
  providerExpiresAt: string | null
  upload?: {
    provider: 'cloudflare-images' | 'mux'
    url: string
    method: 'POST' | 'PUT'
    encoding: string
  }
  code?: string
  file?: { name: string; size: number; sha256: string } | null
}

interface UploadAttempt {
  cancelled: boolean
  abort?: () => void
}

export function McpImageUpload({
  endpoint
}: {
  endpoint: string
}): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { user } = useAuth()
  const token = user?.token
  const anonymous = user?.isAnonymous
  const [job, setJob] = useState<UploadStatus>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const transfer = useRef<UploadAttempt | undefined>(undefined)
  useEffect(
    () => () => {
      const attempt = transfer.current
      if (!attempt) return
      attempt.cancelled = true
      attempt.abort?.()
      transfer.current = undefined
    },
    []
  )
  const request = useCallback(
    async (
      method = 'GET',
      action?: string,
      body?: BodyInit,
      extra?: Record<string, string>
    ) => {
      if (!token || anonymous) throw new Error('Access denied')
      const response = await fetch(endpoint, {
        method,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          Authorization: `JWT ${token}`,
          ...(action ? { 'X-Upload-Action': action } : {}),
          ...extra
        },
        body
      })
      const value = (await response.json()) as { data?: UploadStatus }
      if (!response.ok || !value.data || value.data.code)
        throw new Error('Access denied')
      setJob(value.data)
      return value.data
    },
    [endpoint, token, anonymous]
  )
  useEffect(() => {
    let active = true
    const refresh = () => {
      if (active)
        void request().catch(() => {
          if (active) setError(true)
        })
    }
    refresh()
    const timer = setInterval(refresh, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [request])
  const handleResume = async () => {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      await request('POST', 'resume')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    const attempt: UploadAttempt = { cancelled: false }
    transfer.current = attempt
    setBusy(true)
    setError(false)
    try {
      if (
        file.size >
          (job?.mediaKind === 'video_upload'
            ? videoByteLimit
            : imageByteLimit) ||
        file.size === 0
      )
        throw new Error('Invalid file')
      const digest = new Sha256()
      for (let offset = 0; offset < file.size; offset += 1_048_576) {
        const bytes = await file.slice(offset, offset + 1_048_576).arrayBuffer()
        if (attempt.cancelled) return
        digest.update(new Uint8Array(bytes))
      }
      const sha256 = await digest.digest()
      if (attempt.cancelled) return
      // Admin accepts HEIC/HEIF by extension when the OS omits their MIME type.
      const extensionMime: Record<string, string> = {
        heic: 'image/heic',
        heif: 'image/heif'
      }
      const mime =
        file.type ||
        extensionMime[file.name.split('.').pop()!.toLowerCase()] ||
        ''
      const manifest = {
        name: file.name,
        mime,
        size: file.size,
        sha256: Array.from(sha256, (value) =>
          value.toString(16).padStart(2, '0')
        ).join('')
      }
      const status = await request('POST', 'bind', JSON.stringify(manifest), {
        'Content-Type': 'application/json'
      })
      if (attempt.cancelled) return
      if (!status.upload || status.state !== 'provider_allocated')
        throw new Error('Allocation pending')
      if (status.upload.provider === 'mux') {
        await new Promise<void>((resolve, reject) => {
          const upload = UpChunk.createUpload({
            file,
            endpoint: status.upload!.url,
            chunkSize: 5120
          })
          attempt.abort = () => {
            upload.abort()
            reject(new Error('Transfer stopped'))
          }
          upload.on('success', () => resolve())
          upload.on('error', () => reject(new Error('Transfer failed')))
        })
      } else {
        const controller = new AbortController()
        attempt.abort = () => controller.abort()
        const body = new FormData()
        body.append('file', file)
        const response = await fetch(status.upload.url, {
          method: 'POST',
          body,
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal
        })
        const value = (await response.json()) as { success?: boolean }
        if (!response.ok || value.success !== true)
          throw new Error('Transfer failed')
      }
      if (!attempt.cancelled) await request('POST', 'resume')
    } catch {
      if (!attempt.cancelled) setError(true)
    } finally {
      if (transfer.current === attempt) {
        transfer.current = undefined
        setBusy(false)
      }
    }
  }
  return (
    <Stack spacing={2} sx={{ maxWidth: 640, mx: 'auto', p: 3 }}>
      <Typography variant="h4">
        {job?.mediaKind === 'video_upload'
          ? t('Upload a video')
          : t('Upload an image')}
      </Typography>
      {error && (
        <Alert severity="error">
          {t(
            'Upload unavailable. Your original job is preserved. Check your connection access before trying again.'
          )}
        </Alert>
      )}
      {job && (
        <>
          <Typography>
            {t('Requested by {{client}} for journey {{journey}}', {
              client: job.clientId,
              journey: job.journeyId
            })}
          </Typography>
          <Typography>
            {t('Upload URL expiry estimate: {{deadline}}', {
              deadline: job.providerExpiresAt ?? t('Not allocated')
            })}
          </Typography>
          <Typography role="status">
            {job.state === 'ready'
              ? t(
                  'Ready in your media library. Return to your chat to attach it with a separate save.'
                )
              : job.state === 'provider_allocated'
                ? t(
                    'Upload URL allocated. Choose the same file to start or retry the provider transfer.'
                  )
                : job.state === 'processing' ||
                    job.state === 'reconciling' ||
                    job.state === 'cancel_requested'
                  ? t(
                      'Provider processing or reconciliation is pending. No media is attached.'
                    )
                  : job.state === 'validating' ||
                      job.state === 'dispatch_pending'
                    ? t('Provider allocation is pending. No media is attached.')
                    : job.state === 'transferring'
                      ? t('Uploading your file')
                      : job.state === 'waiting_for_file'
                        ? t('Waiting for one file')
                        : t('This upload has ended.')}
          </Typography>
          {busy && <LinearProgress />}
          {[
            'waiting_for_file',
            'dispatch_pending',
            'provider_allocated'
          ].includes(job.state) && (
            <Button component="label" disabled={busy} variant="contained">
              {t('Choose the same file to upload or resume')}
              <Box
                component="input"
                type="file"
                hidden
                accept={
                  job.mediaKind === 'video_upload'
                    ? 'video/mp4,video/quicktime'
                    : 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/heic,image/heif,.heic,.heif'
                }
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  void handleFile(event)
                }}
              />
            </Button>
          )}
          {['validating', 'dispatch_pending'].includes(job.state) && (
            <Button
              disabled={busy}
              variant="contained"
              onClick={() => {
                void handleResume()
              }}
            >
              {job.mediaKind === 'video_upload'
                ? t('Resume video processing')
                : t('Resume image processing')}
            </Button>
          )}
          {!['ready', 'cancelled', 'failed', 'transfer_expired'].includes(
            job.state
          ) && (
            <Button
              onClick={() => {
                const attempt = transfer.current
                if (attempt) {
                  attempt.cancelled = true
                  attempt.abort?.()
                }
                void request('POST', 'cancel').catch(() => setError(true))
              }}
            >
              {t('Cancel upload')}
            </Button>
          )}
        </>
      )}
    </Stack>
  )
}

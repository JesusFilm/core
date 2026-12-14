import { useApolloClient } from '@apollo/client/react'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import type FormDataType from 'form-data'
import { useTranslation } from 'next-i18next/pages'
import fetch from 'node-fetch'
import { ReactElement, useEffect, useRef, useState } from 'react'
import { ErrorCode, FileRejection, useDropzone } from 'react-dropzone'

import { useJourney } from '@core/journeys/ui/JourneyProvider'
import AlertTriangleIcon from '@core/shared/ui/icons/AlertTriangle'
import CheckBrokenIcon from '@core/shared/ui/icons/CheckBroken'
import Upload1IconIcon from '@core/shared/ui/icons/Upload1'

import { BlockFields_ImageBlock as ImageBlock } from '../../../../../../../../../__generated__/BlockFields'
import { ImageBlockUpdateInput } from '../../../../../../../../../__generated__/globalTypes'
import { useAuth } from '../../../../../../../../libs/auth'
import {
  ImageUploadFileError,
  describeFileContents,
  prepareImageUpload
} from '../../../../../../../../libs/prepareImageUpload'
import {
  sendImageUploadFailureEvent,
  sendImageUploadSuccessEvent
} from '../../../../../../../../libs/sendImageUploadEvent'
import { useCloudflareUploadByFileMutation } from '../../../../../../../../libs/useCloudflareUploadByFileMutation'
import { MAX_IMAGE_UPLOAD_BYTES } from '../../../../../../../../libs/useImageUpload'
import { UploadDropZoneShell } from '../../../UploadDropZoneShell'
import { prependCloudflareImage } from '../../MediaLibrary/prependCloudflareImage'

// Labels a wrong-type file by its contents for the failure event. Analytics
// must never break the upload UI, so a file that can't be read goes unlabelled.
async function detectRejectedFileType(
  file: File,
  errorCode: string | undefined
): Promise<string | undefined> {
  if (errorCode !== ErrorCode.FileInvalidType) return
  try {
    return await describeFileContents(file)
  } catch {
    return undefined
  }
}

// Sends the failure event for a file that was not uploaded. Labelling it reads
// its contents, so callers don't wait for this: it must not hold up the next
// drop.
async function sendFileFailureEvent(
  file: File,
  fileErrorCode: ErrorCode | undefined,
  eventErrorCode: string
): Promise<void> {
  sendImageUploadFailureEvent({
    fileSize: file.size,
    fileType: file.type,
    errorCode: eventErrorCode,
    detectedFileType: await detectRejectedFileType(file, fileErrorCode)
  })
}

interface ImageUploadProps {
  onChange: (input: ImageBlockUpdateInput) => void
  setUploading?: (uploading?: boolean) => void
  onUploaded?: () => void
  selectedBlock?: ImageBlock | null
  loading?: boolean
  error?: boolean
}

export function ImageUpload({
  onChange,
  selectedBlock,
  setUploading,
  onUploaded,
  loading,
  error
}: ImageUploadProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const { cache } = useApolloClient()
  const { journey } = useJourney()
  const { user } = useAuth()
  const [createCloudflareUploadByFile] = useCloudflareUploadByFileMutation()
  const [success, setSuccess] = useState<boolean | undefined>(undefined)
  const [errorCode, setErrorCode] = useState<ErrorCode>()
  const successResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  )
  const dropInFlightRef = useRef(false)

  // A failure belongs to the block it happened on. Only a failure is cleared:
  // a successful upload changes the block too, and keeps its success message.
  useEffect(() => {
    setErrorCode(undefined)
    setSuccess((previous) => (previous === false ? undefined : previous))
  }, [selectedBlock])

  useEffect(() => {
    return () => {
      if (successResetTimerRef.current != null) {
        clearTimeout(successResetTimerRef.current)
      }
    }
  }, [])

  async function handleDrop(
    acceptedFiles: File[],
    rejectedFiles: FileRejection[]
  ): Promise<void> {
    // Preparing an SVG runs before the parent marks the upload as loading, so
    // a second drop would otherwise race the first one
    if (dropInFlightRef.current) return
    dropInFlightRef.current = true
    try {
      await uploadDroppedFile(acceptedFiles, rejectedFiles)
    } finally {
      dropInFlightRef.current = false
    }
  }

  async function uploadDroppedFile(
    acceptedFiles: File[],
    rejectedFiles: FileRejection[]
  ): Promise<void> {
    // A new attempt clears the last one's error at once, not after the file is
    // prepared and the upload URL is fetched. It also cancels the last
    // success's reset, which would otherwise hide this attempt's failure.
    if (successResetTimerRef.current != null) {
      clearTimeout(successResetTimerRef.current)
      successResetTimerRef.current = null
    }
    setSuccess(undefined)
    setErrorCode(undefined)

    if (rejectedFiles.length > 0) {
      const rejection = rejectedFiles[0]
      const rejectionCode = rejection.errors[0].code as ErrorCode
      setErrorCode(rejectionCode)
      setUploading?.(false)
      setSuccess(false)
      void sendFileFailureEvent(rejection.file, rejectionCode, rejectionCode)
      return
    }

    const droppedFile = acceptedFiles[0]
    let file: File
    try {
      file = await prepareImageUpload(droppedFile)
    } catch (prepareError) {
      const prepareErrorCode =
        prepareError instanceof ImageUploadFileError
          ? prepareError.code
          : undefined
      setErrorCode(prepareErrorCode)
      setUploading?.(false)
      setSuccess(false)
      void sendFileFailureEvent(
        droppedFile,
        prepareErrorCode,
        prepareErrorCode ?? 'upload-prepare-failed'
      )
      return
    }

    const { data } = await createCloudflareUploadByFile({
      variables: { journeyId: journey?.id }
    })
    setUploading?.(true)
    setSuccess(undefined)
    setErrorCode(undefined)

    if (data?.createCloudflareUploadByFile?.uploadUrl != null) {
      const formData = new FormData()
      formData.append('file', file)

      const uploadUrl = data.createCloudflareUploadByFile.uploadUrl
      try {
        const response = await (
          await fetch(uploadUrl, {
            method: 'POST',
            body: formData as unknown as FormDataType
          })
        ).json()

        response.success === true ? setSuccess(true) : setSuccess(false)
        if (response.errors?.length) {
          const cloudflareError = response.errors[0].code
          setSuccess(false)
          setUploading?.(false)
          setErrorCode(cloudflareError as ErrorCode)
          sendImageUploadFailureEvent({
            fileSize: droppedFile.size,
            fileType: droppedFile.type,
            errorCode: String(cloudflareError)
          })
          return
        }

        const cloudflareId = response?.result?.id
        const cloudflareUploadKey =
          process.env.NEXT_PUBLIC_CLOUDFLARE_UPLOAD_KEY
        if (
          cloudflareId == null ||
          cloudflareUploadKey == null ||
          cloudflareUploadKey === ''
        ) {
          setSuccess(false)
          setUploading?.(false)
          sendImageUploadFailureEvent({
            fileSize: droppedFile.size,
            fileType: droppedFile.type,
            errorCode: 'upload-invalid-response'
          })
          return
        }
        const url = `https://imagedelivery.net/${cloudflareUploadKey}/${cloudflareId}`
        // Only prepend optimistically when the uploader is known. Writing a
        // placeholder userId would later compare unequal to the resolved user
        // id and mislabel the caller's own upload as a teammate's "Team" tile.
        if (user?.id != null) {
          prependCloudflareImage(
            cache,
            { id: cloudflareId, url, blurhash: null, userId: user.id },
            false
          )
        }
        onUploaded?.()
        onChange({
          src: `${url}/public`,
          scale: 100,
          focalLeft: 50,
          focalTop: 50
        })
        successResetTimerRef.current = setTimeout(
          () => setSuccess(undefined),
          4000
        )
        setUploading?.(undefined)
        sendImageUploadSuccessEvent({
          fileSize: droppedFile.size,
          fileType: droppedFile.type
        })
      } catch {
        setSuccess(false)
        setUploading?.(false)
        sendImageUploadFailureEvent({
          fileSize: droppedFile.size,
          fileType: droppedFile.type,
          errorCode: 'upload-exception'
        })
      }
    }
  }

  const { getRootProps, open, getInputProps, isDragAccept } = useDropzone({
    onDrop: handleDrop,
    noClick: true,
    maxSize: MAX_IMAGE_UPLOAD_BYTES,
    accept: {
      'image/png': [],
      'image/jpeg': [],
      'image/gif': [],
      'image/svg+xml': [],
      // Extensions keep .heic/.heif visible in the file picker where the OS doesn't know these types
      'image/heic': ['.heic'],
      'image/heif': ['.heif'],
      'image/webp': []
    }
  })

  const uploadSuccess = success === true && selectedBlock?.src != null
  // success is false after any failed upload, including failures with no
  // dropzone error code, which show the generic message
  const hasError = error === true || errorCode != null || success === false

  function getErrorMessage(errorCode: ErrorCode | undefined) {
    switch (errorCode) {
      case ErrorCode.FileTooLarge: {
        return t(
          'File size exceeds the maximum allowed size (10 MB). Please choose a smaller file'
        )
      }
      case ErrorCode.FileInvalidType: {
        return t(
          'File type not accepted. Please upload one of the following: (PNG, JPG, GIF, SVG, HEIC, or WebP)'
        )
      }
      default: {
        return t('Something went wrong, try again')
      }
    }
  }

  return (
    <Stack
      {...getRootProps({ isDragAccept })}
      data-testid="ImageUpload"
      sx={{
        alignItems: 'center',
        gap: 1,
        px: 6,
        py: 3
      }}
    >
      <input {...getInputProps()} />
      <UploadDropZoneShell
        data-testid="drop zone"
        isDragAccept={isDragAccept}
        isActive={loading === true}
        hasError={hasError}
        noBorder={loading === true || uploadSuccess || hasError}
      >
        {loading || (!uploadSuccess && !hasError) ? (
          <Upload1IconIcon
            sx={{
              display: { xs: 'none', sm: 'flex' },
              fontSize: 30,
              color: 'secondary.light'
            }}
          />
        ) : uploadSuccess ? (
          <CheckBrokenIcon
            sx={{
              display: { xs: 'none', sm: 'flex' },
              fontSize: 30,
              color: 'success.main'
            }}
          />
        ) : (
          <AlertTriangleIcon
            sx={{
              display: { xs: 'none', sm: 'flex' },
              fontSize: 30,
              color: 'primary.main'
            }}
          />
        )}
        <Stack
          sx={{
            alignItems: 'center',
            display: { xs: 'none', sm: 'flex' }
          }}
        >
          {loading || uploadSuccess || hasError ? (
            <Typography
              sx={{
                color: loading
                  ? 'secondary.main'
                  : uploadSuccess
                    ? 'success.main'
                    : 'error.main'
              }}
              variant="body1"
            >
              {loading
                ? t('Uploading...')
                : uploadSuccess
                  ? t('Upload Successful!')
                  : t('Upload Failed!')}
            </Typography>
          ) : (
            <Typography
              variant="body1"
              sx={{
                color: 'secondary.main'
              }}
            >
              {t('Drop an image here')}
            </Typography>
          )}
        </Stack>
        <Button
          variant="blockOutlined"
          color="solid"
          size="small"
          disabled={loading === true}
          onClick={open}
          sx={{
            width: { xs: '100%', sm: 'auto' },
            minWidth: { sm: 160 }
          }}
        >
          {t('Upload file')}
        </Button>
      </UploadDropZoneShell>
      <Stack
        direction="row"
        spacing={1}
        sx={{
          color: hasError ? 'error.main' : 'secondary.light',
          mt: 1,
          alignItems: 'flex-start'
        }}
      >
        <AlertTriangleIcon
          fontSize="small"
          sx={{
            display: hasError ? 'flex' : 'none'
          }}
        />
        <Typography variant="caption">
          {hasError
            ? getErrorMessage(errorCode)
            : t('Maximum file size: 10 MB')}
        </Typography>
      </Stack>
    </Stack>
  )
}

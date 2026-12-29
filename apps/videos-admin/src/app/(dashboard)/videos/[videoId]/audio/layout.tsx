'use client'
import { useMutation, useQuery } from '@apollo/client/react'
import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/Delete'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import PublishIcon from '@mui/icons-material/Publish'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import IconButton from '@mui/material/IconButton'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useParams, usePathname, useRouter } from 'next/navigation'
import { useSnackbar } from 'notistack'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { graphql } from '@core/shared/gql'

import {
  PublishedChip,
  isPublishPending
} from '../../../../../components/PublishedChip'
import { DEFAULT_VIDEO_LANGUAGE_ID } from '../../constants'

import {
  IncompleteVideoVariantUploadItems,
  type VideoVariantUploadRow,
  incompleteUploadStatuses
} from './_IncompleteVideoVariantUploadItems'

const GET_ADMIN_VIDEO_VARIANTS = graphql(`
  query GetAdminVideoVariants($id: ID!, $languageId: ID) {
    adminVideo(id: $id) {
      id
      slug
      published
      variants(input: { onlyPublished: false }) {
        id
        published
        reconciliation {
          status
          published
          retryAt
        }
        language {
          id
          slug
          name(languageId: $languageId) {
            value
          }
        }
      }
    }
  }
`)

const GET_VIDEO_VARIANT_UPLOADS = graphql(`
  query GetVideoVariantUploads(
    $input: VideoVariantUploadsFilter
    $limit: Int
    $languageId: ID
  ) {
    videoVariantUploads(input: $input, limit: $limit) {
      id
      source
      sourceKey
      status
      videoId
      languageId
      language {
        id
        name(languageId: $languageId) {
          value
        }
      }
      edition
      originalFilename
      contentType
      contentLength
      errorMessage
      r2AssetId
      muxVideoId
      muxNonStandardInputDetectedAt
      videoVariantId
      updatedAt
      createdAt
      clearableAt
    }
  }
`)

const supersessionEvidenceStatuses: Array<VideoVariantUploadRow['status']> = [
  'variantCreated'
]

function partitionVideoVariantUploads(uploads: VideoVariantUploadRow[]): {
  outstandingUploads: VideoVariantUploadRow[]
  supersededUploads: VideoVariantUploadRow[]
} {
  const successfulAttempts = uploads.filter(
    (upload) => upload.status === 'variantCreated'
  )
  const incompleteAttempts = uploads.filter(
    (upload) => upload.status !== 'variantCreated'
  )

  const isSuperseded = (upload: VideoVariantUploadRow): boolean =>
    upload.createdAt != null &&
    successfulAttempts.some(
      (success) =>
        success.videoId === upload.videoId &&
        success.languageId === upload.languageId &&
        success.edition === upload.edition &&
        success.createdAt != null &&
        Date.parse(success.createdAt) > Date.parse(upload.createdAt as string)
    )

  return {
    outstandingUploads: incompleteAttempts.filter(
      (upload) => !isSuperseded(upload)
    ),
    supersededUploads: incompleteAttempts.filter(isSuperseded)
  }
}

const RESUME_VIDEO_VARIANT_UPLOAD = graphql(`
  mutation ResumeVideoVariantUpload(
    $id: ID!
    $downloadable: Boolean
    $maxResolution: MaxResolutionTier
  ) {
    videoVariantUploadResume(
      id: $id
      downloadable: $downloadable
      maxResolution: $maxResolution
    ) {
      id
      status
      errorMessage
      muxVideoId
      muxNonStandardInputDetectedAt
      videoVariantId
      updatedAt
    }
  }
`)

const CLEAR_VIDEO_VARIANT_UPLOAD = graphql(`
  mutation ClearVideoVariantUpload($id: ID!, $discardCompletedFile: Boolean) {
    videoVariantUploadClear(
      id: $id
      discardCompletedFile: $discardCompletedFile
    ) {
      id
      clearedAt
    }
  }
`)

// A pending publish only lands on api-media's 15-minute reconciliation sweep
// (workers/videoVariantReconciliation/config.ts), and each poll refetches the
// whole variant list, so polling faster than this buys nothing.
const PENDING_PUBLISH_POLL_INTERVAL_MS = 15000

export default function ClientLayout({
  children
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const { enqueueSnackbar } = useSnackbar()
  const [reloadOnPathChange, setReloadOnPathChange] = useState(false)
  const [resumingUploadId, setResumingUploadId] = useState<string | null>(null)
  const [isResumeRequestInFlight, setIsResumeRequestInFlight] = useState(false)
  const [clearingUploadId, setClearingUploadId] = useState<string | null>(null)
  const { videoId } = useParams<{ videoId: string }>()

  const {
    data,
    loading,
    refetch,
    startPolling: startVariantPolling,
    stopPolling: stopVariantPolling
  } = useQuery(GET_ADMIN_VIDEO_VARIANTS, {
    variables: { id: videoId, languageId: DEFAULT_VIDEO_LANGUAGE_ID }
  })

  const {
    data: uploadsData,
    refetch: refetchUploads,
    startPolling: startUploadPolling,
    stopPolling: stopUploadPolling
  } = useQuery(GET_VIDEO_VARIANT_UPLOADS, {
    variables: {
      input: { videoId, statuses: incompleteUploadStatuses },
      limit: 100,
      languageId: DEFAULT_VIDEO_LANGUAGE_ID
    },
    fetchPolicy: 'cache-and-network'
  })

  // Successful attempts are only supersession evidence. They are fetched
  // separately so they cannot evict incomplete attempts from the 100-row
  // budget above (rows are ordered by updatedAt desc across all languages).
  const {
    data: successfulUploadsData,
    startPolling: startSuccessfulUploadPolling,
    stopPolling: stopSuccessfulUploadPolling
  } = useQuery(GET_VIDEO_VARIANT_UPLOADS, {
    variables: {
      input: { videoId, statuses: supersessionEvidenceStatuses },
      limit: 500,
      languageId: DEFAULT_VIDEO_LANGUAGE_ID
    },
    fetchPolicy: 'cache-and-network'
  })

  const [resumeVideoVariantUpload] = useMutation(RESUME_VIDEO_VARIANT_UPLOAD)
  const [clearVideoVariantUpload] = useMutation(CLEAR_VIDEO_VARIANT_UPLOAD)

  const { outstandingUploads, supersededUploads } = useMemo(
    () =>
      partitionVideoVariantUploads([
        ...(uploadsData?.videoVariantUploads ?? []),
        ...(successfulUploadsData?.videoVariantUploads ?? [])
      ] as VideoVariantUploadRow[]),
    [
      uploadsData?.videoVariantUploads,
      successfulUploadsData?.videoVariantUploads
    ]
  )

  useEffect(() => {
    if (reloadOnPathChange) {
      void refetch()
      void refetchUploads()
    }
    setReloadOnPathChange(
      (pathname?.includes('add') ||
        pathname?.includes('delete') ||
        /\/audio\/[^/]+$/.test(pathname || '')) ??
        false
    )
  }, [pathname])

  useEffect(() => {
    if (outstandingUploads.length > 0 || resumingUploadId != null) {
      startUploadPolling(3000)
      startSuccessfulUploadPolling(3000)
      return () => {
        stopUploadPolling()
        stopSuccessfulUploadPolling()
      }
    }

    stopUploadPolling()
    stopSuccessfulUploadPolling()
  }, [
    outstandingUploads.length,
    resumingUploadId,
    startUploadPolling,
    stopUploadPolling,
    startSuccessfulUploadPolling,
    stopSuccessfulUploadPolling
  ])

  const hasPendingPublish = useMemo(
    () => (data?.adminVideo.variants ?? []).some(isPublishPending),
    [data?.adminVideo.variants]
  )

  useEffect(() => {
    if (hasPendingPublish) {
      startVariantPolling(PENDING_PUBLISH_POLL_INTERVAL_MS)
      return () => stopVariantPolling()
    }

    stopVariantPolling()
  }, [hasPendingPublish, startVariantPolling, stopVariantPolling])

  const completeResumedUpload = useCallback(() => {
    setResumingUploadId(null)
    enqueueSnackbar('Audio language restored', { variant: 'success' })
    void refetch()
    void refetchUploads()
  }, [enqueueSnackbar, refetch, refetchUploads])

  useEffect(() => {
    if (resumingUploadId == null || isResumeRequestInFlight) return

    const upload = outstandingUploads.find((row) => row.id === resumingUploadId)
    if (upload == null) {
      completeResumedUpload()
      return
    }

    if (upload.status === 'failed') {
      setResumingUploadId(null)
      enqueueSnackbar(upload.errorMessage ?? 'Video upload resume failed', {
        variant: 'error'
      })
    }
  }, [
    completeResumedUpload,
    enqueueSnackbar,
    resumingUploadId,
    isResumeRequestInFlight,
    outstandingUploads
  ])

  const handleAddAudioLanguage = useCallback((): void => {
    router.push(`/videos/${videoId}/audio/add`, {
      scroll: false
    })
  }, [router, videoId])

  const handleVariantClick = useCallback(
    (variantId: string): void => {
      router.push(`/videos/${videoId}/audio/${variantId}`, {
        scroll: false
      })
    },
    [router, videoId]
  )

  const handlePreviewClick = useCallback(
    (
      event: React.MouseEvent,
      videoSlug: string,
      languageSlug: string
    ): void => {
      event.stopPropagation()
      window.open(
        `${process.env.NEXT_PUBLIC_WATCH_URL ?? ''}/watch/${videoSlug}.html/${languageSlug}.html`,
        '_blank',
        'noopener,noreferrer'
      )
    },
    []
  )

  const handleDeleteClick = useCallback(
    (event: React.MouseEvent, variantId: string): void => {
      event.stopPropagation()
      router.push(`/videos/${videoId}/audio/${variantId}/delete`, {
        scroll: false
      })
    },
    [router, videoId]
  )

  const handlePublishAllClick = useCallback(() => {
    if (!data?.adminVideo.variants) return
    const draftVariants = data.adminVideo.variants.filter((v) => !v.published)
    if (draftVariants.length === 0) {
      enqueueSnackbar('No draft audio languages to publish', {
        variant: 'info'
      })
      return
    }
    router.push(`/videos/${videoId}/audio/publishAll`, { scroll: false })
  }, [data?.adminVideo.variants, enqueueSnackbar, router, videoId])

  const handleResumeUpload = useCallback(
    async (uploadId: string) => {
      setIsResumeRequestInFlight(true)
      try {
        const result = await resumeVideoVariantUpload({
          variables: {
            id: uploadId,
            downloadable: true,
            maxResolution: 'uhd'
          }
        })
        const upload = result.data?.videoVariantUploadResume

        if (upload?.status === 'variantCreated') {
          completeResumedUpload()
          return
        }

        if (upload?.status === 'failed') {
          setResumingUploadId(null)
          enqueueSnackbar(upload.errorMessage ?? 'Video upload resume failed', {
            variant: 'error'
          })
          return
        }

        setResumingUploadId(uploadId)
        await refetchUploads()
      } catch (error) {
        setResumingUploadId(null)
        enqueueSnackbar(
          error instanceof Error ? error.message : 'Video upload resume failed',
          { variant: 'error' }
        )
      } finally {
        setIsResumeRequestInFlight(false)
      }
    },
    [
      completeResumedUpload,
      enqueueSnackbar,
      refetchUploads,
      resumeVideoVariantUpload
    ]
  )

  const handleClearUpload = useCallback(
    async (uploadId: string, discardCompletedFile: boolean) => {
      setClearingUploadId(uploadId)
      try {
        await clearVideoVariantUpload({
          variables: { id: uploadId, discardCompletedFile }
        })
        enqueueSnackbar('Upload cleared', { variant: 'success' })
      } catch (error) {
        enqueueSnackbar(
          error instanceof Error ? error.message : 'Could not clear upload',
          { variant: 'error' }
        )
      }
      // Refetch after a refusal too: it usually means the row has moved on.
      await refetchUploads()
      setClearingUploadId(null)
    },
    [clearVideoVariantUpload, enqueueSnackbar, refetchUploads]
  )

  const renderContent = () => {
    if (loading) {
      return (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: 'calc(100% - 60px)',
            gap: 2
          }}
        >
          <CircularProgress size={40} />
          <Typography
            variant="body2"
            sx={{
              color: 'text.secondary'
            }}
          >
            Loading audio languages...
          </Typography>
        </Box>
      )
    }

    if (
      (!data?.adminVideo.variants || data.adminVideo.variants.length === 0) &&
      outstandingUploads.length === 0 &&
      supersededUploads.length === 0
    ) {
      return (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: 'calc(100% - 60px)',
            gap: 2
          }}
        >
          <Typography
            variant="body2"
            sx={{
              color: 'text.secondary'
            }}
          >
            No audio languages found
          </Typography>
        </Box>
      )
    }

    return (
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          mt: 1
        }}
      >
        <List disablePadding>
          <IncompleteVideoVariantUploadItems
            outstandingUploads={outstandingUploads}
            supersededUploads={supersededUploads}
            resumingUploadId={resumingUploadId}
            isResumeRequestInFlight={isResumeRequestInFlight}
            clearingUploadId={clearingUploadId}
            onClearUpload={(uploadId, discardCompletedFile) =>
              void handleClearUpload(uploadId, discardCompletedFile)
            }
            onAddAudioLanguage={handleAddAudioLanguage}
            onResumeUpload={(uploadId) => void handleResumeUpload(uploadId)}
          />
          {(data?.adminVideo.variants ?? []).map((variant) => {
            const canPreview =
              variant.published &&
              data?.adminVideo?.published &&
              data?.adminVideo?.slug &&
              variant.language?.slug

            return (
              <ListItem
                key={variant.id}
                onClick={() => handleVariantClick(variant.id)}
                sx={{
                  border: '1px solid',
                  borderColor: 'divider',
                  backgroundColor: 'background.default',
                  borderRadius: 1,
                  p: 1,
                  mb: 1,
                  '&:hover': {
                    cursor: 'pointer',
                    backgroundColor: 'action.hover'
                  },
                  transition: 'background-color 0.3s ease',
                  minHeight: 66,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <ListItemText
                    primary={variant.language.name[0].value}
                    secondary={variant.language.id}
                  />
                  <PublishedChip
                    published={variant.published}
                    pending={isPublishPending(variant)}
                  />
                </Box>
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <IconButton
                    size="small"
                    onClick={
                      canPreview &&
                      data?.adminVideo?.slug &&
                      variant.language?.slug
                        ? (event) =>
                            handlePreviewClick(
                              event,
                              data.adminVideo.slug,
                              variant.language.slug as string
                            )
                        : undefined
                    }
                    aria-label="preview variant"
                    disabled={!canPreview}
                    sx={{
                      color: canPreview ? 'primary.main' : 'action.disabled',
                      '&:hover': canPreview
                        ? {
                            backgroundColor: 'primary.light',
                            color: 'primary.contrastText'
                          }
                        : {},
                      '&.Mui-disabled': {
                        color: 'action.disabled'
                      }
                    }}
                  >
                    <OpenInNewIcon fontSize="small" />
                  </IconButton>
                  <IconButton
                    size="small"
                    onClick={(event) => handleDeleteClick(event, variant.id)}
                    aria-label="delete variant"
                    sx={{
                      color: 'error.main',
                      '&:hover': {
                        backgroundColor: 'error.light',
                        color: 'error.contrastText'
                      }
                    }}
                  >
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
              </ListItem>
            )
          })}
        </List>
      </Box>
    )
  }

  return (
    <>
      <Stack
        sx={{
          border: '1px solid',
          borderColor: 'divider',
          overflow: 'hidden',
          borderRadius: 1,
          width: '100%',
          p: 2,
          height: 'calc(100vh - 260px)',
          minHeight: 420,
          maxHeight: 'calc(100vh - 220px)'
        }}
      >
        {/* Custom header with both buttons */}
        <Stack
          direction="row"
          sx={{
            justifyContent: 'space-between',
            alignItems: 'center',
            mb: 2
          }}
        >
          <Typography variant="h6" component="h2">
            Audio Languages
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button
              variant="outlined"
              startIcon={<PublishIcon />}
              onClick={handlePublishAllClick}
              disabled={loading}
              size="small"
            >
              Publish All
            </Button>
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={handleAddAudioLanguage}
              size="small"
            >
              Add Audio Language
            </Button>
          </Stack>
        </Stack>

        {/* Content */}
        <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          {renderContent()}
        </Box>
      </Stack>
      {children}
    </>
  )
}

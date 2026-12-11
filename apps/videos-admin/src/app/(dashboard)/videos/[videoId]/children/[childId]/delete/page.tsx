'use client'
import { useMutation, useSuspenseQuery } from '@apollo/client/react'
import { useRouter } from 'next/navigation'
import { enqueueSnackbar } from 'notistack'
import { use } from 'react'

import { graphql } from '@core/shared/gql'
import { Dialog } from '@core/shared/ui/Dialog'

import { getErrorMessage } from '../../../../../../../libs/getErrorMessage'

const REMOVE_VIDEO_CHILD = graphql(`
  mutation RemoveVideoChild($input: VideoUpdateInput!) {
    videoUpdate(input: $input) {
      id
      children {
        id
        title {
          id
          value
        }
        images(aspectRatio: banner) {
          id
          mobileCinematicHigh
        }
        imageAlt {
          id
          value
        }
      }
    }
  }
`)

const GET_VIDEO_CHILDREN = graphql(`
  query GetVideoChildren($id: ID!) {
    adminVideo(id: $id) {
      id
      children {
        id
      }
    }
  }
`)

interface DeleteChildProps {
  params: Promise<{
    videoId: string
    childId: string
  }>
}

export default function DeleteChild({ params }: DeleteChildProps) {
  const { videoId, childId } = use(params)
  const router = useRouter()
  const { data } = useSuspenseQuery(GET_VIDEO_CHILDREN, {
    variables: { id: videoId }
  })
  const returnUrl = `/videos/${videoId}/children`
  const [removeVideoChild, { loading }] = useMutation(REMOVE_VIDEO_CHILD)

  const handleRemoveChild = async (): Promise<void> => {
    // Remove child by updating the childIds array without the removed child
    const updatedChildIds = data.adminVideo.children
      .map((video) => video.id)
      .filter((id) => id !== childId)

    await removeVideoChild({
      variables: {
        input: {
          id: videoId,
          childIds: updatedChildIds
        }
      },
      onCompleted: () => {
        enqueueSnackbar('Successfully removed child video.', {
          variant: 'success'
        })
        router.push(returnUrl, {
          scroll: false
        })
      },
      onError: (error) => {
        enqueueSnackbar(
          getErrorMessage(error, 'Failed to remove child video.'),
          {
            variant: 'error'
          }
        )
      }
    })
  }
  return (
    <Dialog
      open={true}
      onClose={() =>
        router.push(returnUrl, {
          scroll: false
        })
      }
      dialogTitle={{
        title: 'Remove Child Video',
        closeButton: true
      }}
      dialogAction={{
        onSubmit: handleRemoveChild,
        submitLabel: 'Remove',
        closeLabel: 'Cancel'
      }}
      loading={loading}
    >
      {`Are you sure you want to remove the video child? This will not delete the child, but will remove it from the parent association. This action cannot be undone.`}
    </Dialog>
  )
}

'use client'

import { useParams } from 'next/navigation'
import { ReactElement } from 'react'

import { VideoMediaValidation } from '../_VideoMediaValidation'

export default function VideoValidationPage(): ReactElement {
  const { videoId } = useParams<{ videoId: string }>()

  return <VideoMediaValidation videoId={videoId} />
}

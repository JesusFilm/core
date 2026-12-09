'use client'
import { useQuery } from '@apollo/client/react'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { ReactElement, useEffect } from 'react'

import { graphql } from '@core/shared/gql'

import { getVideoChildrenLabel } from '../../../../../libs/getVideoChildrenLabel'

import { TabLabel } from './_TabLabel'

const GET_TAB_DATA = graphql(`
  query GetTabData($id: ID!) {
    adminVideo(id: $id) {
      id
      label
      variantLanguagesCount
      videoEditions {
        id
      }
      children {
        id
      }
    }
  }
`)

type VideoTabViewProps = {
  currentTab: string
  videoId: string
}

export function VideoTabView({
  currentTab,
  videoId
}: VideoTabViewProps): ReactElement {
  const params = useSearchParams()
  const pathname = usePathname()
  const { data, refetch } = useQuery(GET_TAB_DATA, {
    variables: {
      id: videoId
    }
  })

  const showVideoChildren: boolean =
    data?.adminVideo.label === 'collection' ||
    data?.adminVideo.label === 'featureFilm' ||
    data?.adminVideo.label === 'series'

  const videoLabel = getVideoChildrenLabel(data?.adminVideo.label)

  const tabs = [
    {
      label: 'Metadata',
      value: 'metadata',
      count: null,
      href: `/videos/${videoId}`
    },
    {
      label: 'Validation',
      value: 'validation',
      count: null,
      href: `/videos/${videoId}/validation`
    },
    {
      label: 'Audio Languages',
      value: 'audio',
      count: data?.adminVideo.variantLanguagesCount,
      href: `/videos/${videoId}/audio`
    },
    {
      label: 'Editions',
      value: 'editions',
      count: data?.adminVideo.videoEditions.length,
      href: `/videos/${videoId}/editions`
    },
    {
      label: 'Restrictions',
      value: 'restrictions',
      count: null,
      href: `/videos/${videoId}/restrictions`
    },
    {
      label: 'Troubleshooting',
      value: 'troubleshooting',
      count: null,
      href: `/videos/${videoId}/troubleshooting`
    }
  ]
  if (showVideoChildren && videoLabel != null) {
    tabs.splice(2, 0, {
      label: 'Children',
      value: 'children',
      count: data?.adminVideo.children.length ?? 0,
      href: `/videos/${videoId}/children`
    })
  }
  useEffect(() => {
    if (params?.get('update') === 'information') void refetch()
  }, [params])

  useEffect(() => {
    void refetch()
  }, [pathname])
  return (
    <Tabs value={currentTab} aria-label="video-edit-tabs">
      {tabs.map((tab) => (
        <Tab
          key={tab.value}
          value={tab.value}
          label={<TabLabel label={tab.label} count={tab.count ?? undefined} />}
          component={Link}
          href={tab.href}
        />
      ))}
    </Tabs>
  )
}

import { gql } from '@apollo/client'

import { ACTION_FIELDS } from '../../libs/action/actionFields'

export const VIDEO_FIELDS = gql`
  ${ACTION_FIELDS}
  fragment VideoFields on VideoBlock {
    id
    parentBlockId
    parentOrder
    muted
    autoplay
    startAt
    endAt
    posterBlockId
    fullsize
    videoId
    videoVariantLanguageId
    source
    title
    description
    image
    duration
    objectFit
    showGeneratedSubtitles
    subtitleLanguage {
      id
      bcp47
    }
    mediaVideo {
      ... on Video {
        id
        title(primary: true) {
          value
        }
        images(aspectRatio: banner) {
          mobileCinematicHigh
        }
        # The variant in the block's language (api-journeys passes
        # videoVariantLanguageId on the entity reference). Select its language
        # here rather than Video.variantLanguages: that lists every language the
        # video is in (~2,000 for some films), and api-languages had to resolve
        # each one on every journey load.
        variant {
          id
          hls
          language {
            id
            name {
              value
              primary
            }
          }
        }
      }
      ... on MuxVideo {
        id
        assetId
        playbackId
      }
      ... on YouTube {
        id
      }
    }
    action {
      ...ActionFields
    }
    eventLabel
    endEventLabel
    customizable
    notes
  }
`

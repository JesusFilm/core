import { ApolloLink, InMemoryCache } from '@apollo/client'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getOperationAST } from 'graphql'
import { SnackbarProvider } from 'notistack'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'

import { BlockFields_ImageBlock as ImageBlock } from '../../../../../../../__generated__/BlockFields'
import { GetJourney_journey as Journey } from '../../../../../../../__generated__/GetJourney'
import {
  JourneyImageBlockCreate,
  JourneyImageBlockCreateVariables
} from '../../../../../../../__generated__/JourneyImageBlockCreate'
import {
  JourneyImageBlockUpdate,
  JourneyImageBlockUpdateVariables
} from '../../../../../../../__generated__/JourneyImageBlockUpdate'
import { JOURNEY_IMAGE_BLOCK_ASSOCIATION_UPDATE } from '../../../../../../libs/useJourneyImageBlockAssociationUpdateMutation'
import { JOURNEY_IMAGE_BLOCK_CREATE } from '../../../../../../libs/useJourneyImageBlockCreateMutation'
import { JOURNEY_IMAGE_BLOCK_DELETE } from '../../../../../../libs/useJourneyImageBlockDeleteMutation'
import { JOURNEY_IMAGE_BLOCK_UPDATE } from '../../../../../../libs/useJourneyImageBlockUpdateMutation'
import {
  listUnsplashCollectionPhotosMock,
  triggerUnsplashDownloadMock,
  unsplashImageInput
} from '../ImageBlockEditor/UnsplashGallery/data'

import { ImageEdit } from './ImageEdit'

vi.mock('@mui/material/useMediaQuery', () => ({
  __esModule: true,
  default: vi.fn()
}))

describe('ImageEdit', () => {
  let actionIds: unknown[]

  beforeEach(() => {
    actionIds = []
  })

  function observeActions(mocks: MockLink.MockedResponse[]): ApolloLink {
    return ApolloLink.from([
      new ApolloLink((operation, forward) => {
        if (
          [
            JOURNEY_IMAGE_BLOCK_CREATE,
            JOURNEY_IMAGE_BLOCK_ASSOCIATION_UPDATE,
            JOURNEY_IMAGE_BLOCK_DELETE,
            JOURNEY_IMAGE_BLOCK_UPDATE
          ].some(
            (query) =>
              getOperationAST(query)?.name?.value === operation.operationName
          )
        )
          actionIds.push(operation.getContext().adminActionId)
        return forward(operation)
      }),
      new MockLink(mocks)
    ])
  }
  function expectOneAction(): void {
    expect(actionIds).toHaveLength(2)
    expect(actionIds[0]).toEqual(expect.any(String))
    expect(actionIds[1]).toBe(actionIds[0])
  }

  const image: ImageBlock = {
    id: 'image1.id',
    __typename: 'ImageBlock',
    parentBlockId: null,
    parentOrder: 0,
    src: 'https://imagedelivery.net/cloudflare-key/uploadId/public',
    alt: 'public',
    width: 1920,
    height: 1080,
    blurhash: '',
    scale: null,
    focalLeft: 50,
    focalTop: 50,
    customizable: null
  }

  function getJourneyImageBlockCreateMock(): MockLink.MockedResponse<
    JourneyImageBlockCreate,
    JourneyImageBlockCreateVariables
  > {
    return {
      request: {
        query: JOURNEY_IMAGE_BLOCK_CREATE,
        variables: {
          input: {
            journeyId: 'journey.id',
            ...unsplashImageInput
          }
        }
      },
      result: vi.fn(() => ({
        data: {
          imageBlockCreate: {
            ...image,
            ...unsplashImageInput
          }
        }
      }))
    }
  }

  it('should disaply placeholder icon when no image set', () => {
    render(
      <MockedProvider>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: { primaryImageBlockId: null } as unknown as Journey,
              renderMode: 'admin'
            }}
          >
            <ImageEdit />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(screen.getAllByTestId('Edit2Icon')).toHaveLength(1)
  })

  it('should display the primaryImage', () => {
    render(
      <MockedProvider>
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: {
                primaryImageBlock: {
                  src: 'img.src',
                  alt: 'image.alt'
                }
              } as unknown as Journey,
              renderMode: 'admin'
            }}
          >
            <ImageEdit size="small" />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    expect(screen.getByRole('img')).toBeInTheDocument()
  })

  it.each([
    ['primary', 'primaryImageBlockId'],
    ['creator', 'creatorImageBlockId']
  ] as const)(
    'creates the %s image from gallery selection',
    async (target, field) => {
      const imageBlockCreateMock = getJourneyImageBlockCreateMock()
      const journeyUpdateResult = vi.fn(() => ({
        data: {
          journeyUpdate: {
            __typename: 'Journey',
            id: 'journey.id',
            [field]: {
              id: image.id
            }
          }
        }
      }))

      render(
        <MockedProvider
          link={observeActions([
            listUnsplashCollectionPhotosMock,
            triggerUnsplashDownloadMock,
            imageBlockCreateMock,
            {
              request: {
                query: JOURNEY_IMAGE_BLOCK_ASSOCIATION_UPDATE,
                variables: {
                  id: 'journey.id',
                  input: {
                    [field]: image.id
                  }
                }
              },
              result: journeyUpdateResult
            }
          ])}
        >
          <SnackbarProvider>
            <JourneyProvider
              value={{
                journey: {
                  id: 'journey.id',
                  hostname: null,
                  slug: 'journey-id'
                } as unknown as Journey,
                renderMode: 'admin'
              }}
            >
              <ImageEdit target={target} />
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      )

      fireEvent.click(screen.getByRole('button'))
      await waitFor(() =>
        expect(screen.getByTestId('image-dLAN46E5wVw')).toBeInTheDocument()
      )
      fireEvent.click(
        screen.getByRole('button', {
          name: 'white dome building during daytime'
        })
      )

      await waitFor(() =>
        expect(imageBlockCreateMock.result).toHaveBeenCalled()
      )
      await waitFor(() => expect(journeyUpdateResult).toHaveBeenCalled())
      expectOneAction()
    }
  )

  it.each([
    ['primary', 'primaryImageBlock'],
    ['creator', 'creatorImageBlock']
  ] as const)(
    'updates the %s image from gallery selection',
    async (target, field) => {
      const updateResult = vi.fn(() => ({
        data: {
          imageBlockUpdate: {
            ...image,
            ...unsplashImageInput
          }
        }
      }))
      const imageBlockUpdateMock: MockLink.MockedResponse<
        JourneyImageBlockUpdate,
        JourneyImageBlockUpdateVariables
      > = {
        request: {
          query: JOURNEY_IMAGE_BLOCK_UPDATE,
          variables: {
            id: image.id,
            journeyId: 'journey.id',
            input: unsplashImageInput
          }
        },
        result: updateResult
      }

      render(
        <MockedProvider
          link={observeActions([
            listUnsplashCollectionPhotosMock,
            triggerUnsplashDownloadMock,
            imageBlockUpdateMock
          ])}
        >
          <SnackbarProvider>
            <JourneyProvider
              value={{
                journey: {
                  id: 'journey.id',
                  hostname: null,
                  slug: 'journey-id',
                  [field]: image
                } as unknown as Journey,
                renderMode: 'admin'
              }}
            >
              <ImageEdit target={target} />
            </JourneyProvider>
          </SnackbarProvider>
        </MockedProvider>
      )

      fireEvent.click(screen.getByRole('button'))
      await waitFor(() =>
        expect(screen.getByTestId('image-dLAN46E5wVw')).toBeInTheDocument()
      )
      fireEvent.click(
        screen.getByRole('button', {
          name: 'white dome building during daytime'
        })
      )

      await waitFor(() => expect(updateResult).toHaveBeenCalled())
    }
  )

  it('delete the primaryImage', async () => {
    const cache = new InMemoryCache()
    cache.restore({
      ['Journey:' + 'journey.id']: {
        blocks: [{ __ref: `ImageBlock:${image.id}` }],
        id: 'journey.id',
        __typename: 'Journey',
        primaryImageBlock: {
          __ref: `ImageBlock:${image.id}`
        }
      },
      'ImageBlock:image1.id': {
        ...image
      }
    })

    const imageDeleteResult = vi.fn(() => ({
      data: {
        blockDelete: []
      }
    }))

    const journeyUpdateResult = vi.fn(() => ({
      data: {
        journeyUpdate: {
          __typename: 'Journey',
          id: 'journey.id',
          primaryImageBlock: {
            id: image.id
          }
        }
      }
    }))

    render(
      <MockedProvider
        cache={cache}
        link={observeActions([
          listUnsplashCollectionPhotosMock,
          {
            request: {
              query: JOURNEY_IMAGE_BLOCK_DELETE,
              variables: {
                id: image.id,
                journeyId: 'journey.id'
              }
            },
            result: imageDeleteResult
          },
          {
            request: {
              query: JOURNEY_IMAGE_BLOCK_ASSOCIATION_UPDATE,
              variables: {
                id: 'journey.id',
                input: {
                  primaryImageBlockId: null
                }
              }
            },
            result: journeyUpdateResult
          }
        ])}
      >
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: {
                id: 'journey.id',
                hostname: null,
                slug: 'journey-id',
                primaryImageBlock: { ...image }
              } as unknown as Journey,
              renderMode: 'admin'
            }}
          >
            <ImageEdit />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() =>
      fireEvent.click(screen.getByTestId('imageBlockHeaderDelete'))
    )
    await waitFor(() => expect(imageDeleteResult).toHaveBeenCalled())
    await waitFor(() => expect(journeyUpdateResult).toHaveBeenCalled())
    expectOneAction()
    expect(cache.extract()['Journey:journey.id']?.blocks).toEqual([])
  })

  it('delete the creator image', async () => {
    const cache = new InMemoryCache()
    cache.restore({
      ['Journey:' + 'journey.id']: {
        blocks: [{ __ref: `ImageBlock:${image.id}` }],
        id: 'journey.id',
        __typename: 'Journey',
        primaryImageBlock: {
          __ref: `ImageBlock:${image.id}`
        }
      },
      'ImageBlock:image1.id': {
        ...image
      }
    })

    const imageDeleteResult = vi.fn(() => ({
      data: {
        blockDelete: []
      }
    }))

    const journeyUpdateResult = vi.fn(() => ({
      data: {
        journeyUpdate: {
          __typename: 'Journey',
          id: 'journey.id',
          hostname: null,
          slug: 'journey-id',
          primaryImageBlock: {
            id: image.id
          }
        }
      }
    }))

    render(
      <MockedProvider
        cache={cache}
        link={observeActions([
          listUnsplashCollectionPhotosMock,
          {
            request: {
              query: JOURNEY_IMAGE_BLOCK_DELETE,
              variables: {
                id: image.id,
                journeyId: 'journey.id'
              }
            },
            result: imageDeleteResult
          },
          {
            request: {
              query: JOURNEY_IMAGE_BLOCK_ASSOCIATION_UPDATE,
              variables: {
                id: 'journey.id',
                input: {
                  creatorImageBlockId: null
                }
              }
            },
            result: journeyUpdateResult
          }
        ])}
      >
        <SnackbarProvider>
          <JourneyProvider
            value={{
              journey: {
                id: 'journey.id',
                hostname: null,
                slug: 'journey-id',
                creatorImageBlock: { ...image }
              } as unknown as Journey,
              renderMode: 'admin'
            }}
          >
            <ImageEdit target="creator" />
          </JourneyProvider>
        </SnackbarProvider>
      </MockedProvider>
    )
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() =>
      fireEvent.click(screen.getByTestId('imageBlockHeaderDelete'))
    )
    await waitFor(() => expect(imageDeleteResult).toHaveBeenCalled())
    await waitFor(() => expect(journeyUpdateResult).toHaveBeenCalled())
    expectOneAction()
    expect(cache.extract()['Journey:journey.id']?.blocks).toEqual([])
  })
})

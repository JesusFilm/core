import { MockedProvider } from '@apollo/client/testing/react'
import { sendGTMEvent } from '@next/third-parties/google'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import fetch, { Response } from 'node-fetch'
import { type MockedFunction } from 'vitest'

import { JourneyProvider } from '@core/journeys/ui/JourneyProvider'
import { JourneyFields as Journey } from '@core/journeys/ui/JourneyProvider/__generated__/JourneyFields'

import { BlockFields_ImageBlock as ImageBlock } from '../../../../../../../../../__generated__/BlockFields'
import {
  HEIF_FILE_BYTES,
  PNG_FILE_BYTES,
  WEBP_FILE_BYTES
} from '../../../../../../../../libs/prepareImageUpload/prepareImageUpload.mock'
import { CREATE_CLOUDFLARE_UPLOAD_BY_FILE } from '../../../../../../../../libs/useCloudflareUploadByFileMutation/useCloudflareUploadByFileMutation'
import { prependCloudflareImage } from '../../MediaLibrary/prependCloudflareImage'

import { ImageUpload } from './ImageUpload'

vi.mock('node-fetch', async () => {
  const originalModule = await vi.importActual('node-fetch')
  return {
    __esModule: true,
    ...originalModule,
    default: vi.fn()
  }
})

vi.mock('../../MediaLibrary/prependCloudflareImage', async () => ({
  prependCloudflareImage: vi.fn()
}))

const mockPrependCloudflareImage = prependCloudflareImage as MockedFunction<
  typeof prependCloudflareImage
>

vi.mock('@next/third-parties/google', async () => ({
  sendGTMEvent: vi.fn()
}))

const mockFetch = fetch as MockedFunction<typeof fetch>
const mockSendGTMEvent = sendGTMEvent as MockedFunction<typeof sendGTMEvent>

describe('ImageUpload', () => {
  let originalEnv

  beforeEach(() => {
    originalEnv = process.env
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_CLOUDFLARE_UPLOAD_KEY: 'cloudflare-key'
    }
  })

  afterEach(() => {
    process.env = originalEnv
    mockSendGTMEvent.mockClear()
  })

  const imageBlock: ImageBlock = {
    id: 'imageBlockId',
    __typename: 'ImageBlock',
    src: 'https://images.unsplash.com/photo-1508363778367-af363f107cbb?ixlib=rb-1.2.1&q=80&fm=jpg&crop=entropy&cs=tinysrgb&dl=chester-wade-hLP7lVm4KUE-unsplash.jpg&w=1920',
    alt: 'random image from unsplash',
    width: 1600,
    height: 1067,
    blurhash: 'L9AS}j^-0dVC4Tq[=~PATeXSV?aL',
    parentBlockId: 'card',
    parentOrder: 0,
    scale: null,
    focalLeft: 50,
    focalTop: 50,
    customizable: null
  }

  const cfResponse = {
    result: {
      id: 'uploadId',
      uploaded: '2022-01-31T16:39:28.458Z',
      requireSignedURLs: true,
      variants: [
        'https://imagedelivery.net/cloudflare-key/uploadId/public',
        'https://imagedelivery.net/cloudflare-key/uploadId/thumbnail'
      ],
      draft: true
    },
    errors: [],
    messages: [],
    success: true
  }

  it('should check if the mutations gets called', async () => {
    const result = vi.fn(() => ({
      data: {
        createCloudflareUploadByUrl: {
          id: 'uploadId',
          upload: 'uploadUrl',
          __typename: 'CloudflareImage'
        }
      }
    }))
    const onChange = vi.fn()
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    window.URL.createObjectURL = vi.fn().mockImplementation(() => 'url')
    const input = screen.getByTestId('drop zone')
    const file = new File([PNG_FILE_BYTES], 'testFile.png', {
      type: 'image/png'
    })
    Object.defineProperty(input, 'files', {
      value: [file]
    })
    fireEvent.drop(input)
    await waitFor(() => expect(result).toHaveBeenCalled())
  })

  it.each([
    ['webp', WEBP_FILE_BYTES, 'testFile.webp', 'image/webp'],
    ['heif', HEIF_FILE_BYTES, 'testFile.heif', 'image/heif'],
    ['heif with no reported type', HEIF_FILE_BYTES, 'testFile.heif', '']
  ])('should accept %s files', async (_label, bytes, fileName, fileType) => {
    const result = vi.fn(() => ({
      data: {
        createCloudflareUploadByFile: {
          id: 'uploadId',
          uploadUrl: 'uploadUrl',
          __typename: 'CloudflareImage'
        }
      }
    }))
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result
          }
        ]}
      >
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    window.URL.createObjectURL = vi.fn().mockImplementation(() => 'url')
    const input = screen.getByTestId('drop zone')
    const file = new File([bytes], fileName, { type: fileType })
    Object.defineProperty(input, 'files', {
      value: [file]
    })
    fireEvent.drop(input)
    await waitFor(() => expect(result).toHaveBeenCalled())
    expect(
      screen.queryByText(
        'File type not accepted. Please upload one of the following: (PNG, JPG, GIF, SVG, HEIC, or WebP)'
      )
    ).not.toBeInTheDocument()
  })

  it('should thread the active journeyId into the upload mutation', async () => {
    const result = vi.fn(() => ({
      data: {
        createCloudflareUploadByFile: {
          id: 'uploadId',
          uploadUrl: 'uploadUrl',
          __typename: 'CloudflareImage'
        }
      }
    }))
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE,
              variables: { journeyId: 'journeyId' }
            },
            result
          }
        ]}
      >
        <JourneyProvider
          value={{ journey: { id: 'journeyId' } as unknown as Journey }}
        >
          <ImageUpload
            onChange={vi.fn()}
            loading={false}
            selectedBlock={imageBlock}
          />
        </JourneyProvider>
      </MockedProvider>
    )
    const input = screen.getByTestId('drop zone')
    const file = new File([PNG_FILE_BYTES], 'testFile.png', {
      type: 'image/png'
    })
    Object.defineProperty(input, 'files', { value: [file] })
    fireEvent.drop(input)
    // The mock only matches when journeyId is sent, so being called proves it threaded
    await waitFor(() => expect(result).toHaveBeenCalled())
  })

  it('should call onChange on file drop', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)

    const onChange = vi.fn()
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [
        new File([PNG_FILE_BYTES], 'testFile.png', {
          type: 'image/png'
        })
      ]
    })
    fireEvent.drop(inputEl)
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        src: 'https://imagedelivery.net/cloudflare-key/uploadId/public',
        scale: 100,
        focalLeft: 50,
        focalTop: 50
      })
    )
    expect(screen.getByText('Upload Successful!')).toBeInTheDocument()
  })

  it('should skip optimistic prepend when no authenticated user but still call onChange', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)

    const onChange = vi.fn()
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [
        new File([PNG_FILE_BYTES], 'testFile.png', {
          type: 'image/png'
        })
      ]
    })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        src: 'https://imagedelivery.net/cloudflare-key/uploadId/public',
        scale: 100,
        focalLeft: 50,
        focalTop: 50
      })
    )
    expect(mockPrependCloudflareImage).not.toHaveBeenCalled()
  })

  it('should render drop zone text in default state', () => {
    render(
      <MockedProvider>
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    expect(screen.getByText('Drop an image here')).toBeInTheDocument()
    expect(screen.getByText('Maximum file size: 10 MB')).toBeInTheDocument()
  })

  it('should list heic and heif extensions in the file picker filter', () => {
    render(
      <MockedProvider>
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const accept = screen
      .getByTestId('ImageUpload')
      .querySelector('input[type="file"]')
      ?.getAttribute('accept')
    expect(accept).toContain('.heic')
    expect(accept).toContain('.heif')
  })

  it('should render loading state', () => {
    render(
      <MockedProvider>
        <ImageUpload onChange={vi.fn()} loading selectedBlock={imageBlock} />
      </MockedProvider>
    )
    expect(screen.getByTestId('Upload1Icon')).toBeInTheDocument()
    expect(screen.getByText('Uploading...')).toBeInTheDocument()
  })

  it('should render error state', () => {
    render(
      <MockedProvider>
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
          error
        />
      </MockedProvider>
    )
    expect(screen.getAllByTestId('AlertTriangleIcon')).toHaveLength(2)
    expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
  })

  it('should call setUploading on file drop', async () => {
    const setUploading = vi.fn()
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={vi.fn()}
          setUploading={setUploading}
          loading
          selectedBlock={imageBlock}
          error
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [
        new File([PNG_FILE_BYTES], 'testFile.png', {
          type: 'image/png'
        })
      ]
    })
    fireEvent.drop(inputEl)
    await waitFor(() => expect(setUploading).toHaveBeenCalled())
    expect(screen.getByText('Uploading...')).toBeInTheDocument()
  })

  it('should handle file too large error', async () => {
    const onChange = vi.fn()
    const setUploading = vi.fn()

    render(
      <MockedProvider>
        <ImageUpload
          onChange={onChange}
          setUploading={setUploading}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')

    const largeFile = new File([new ArrayBuffer(11000000)], 'large-image.png', {
      type: 'image/png'
    })

    Object.defineProperty(inputEl, 'files', {
      value: [largeFile]
    })

    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
      expect(
        screen.getByText(
          'File size exceeds the maximum allowed size (10 MB). Please choose a smaller file'
        )
      ).toBeInTheDocument()
      expect(screen.getAllByTestId('AlertTriangleIcon')).toHaveLength(2)
    })

    expect(setUploading).toHaveBeenCalledWith(false)
    expect(onChange).not.toHaveBeenCalled()

    expect(
      screen.getByRole('button', { name: 'Upload file' })
    ).not.toBeDisabled()
  })

  it('should reject files just over 10 MB', async () => {
    const onChange = vi.fn()
    const setUploading = vi.fn()

    render(
      <MockedProvider>
        <ImageUpload
          onChange={onChange}
          setUploading={setUploading}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')

    const boundaryFile = new File(
      [new ArrayBuffer(10_200_000)],
      'boundary.png',
      {
        type: 'image/png'
      }
    )

    Object.defineProperty(inputEl, 'files', {
      value: [boundaryFile]
    })

    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(
        screen.getByText(
          'File size exceeds the maximum allowed size (10 MB). Please choose a smaller file'
        )
      ).toBeInTheDocument()
    })

    expect(onChange).not.toHaveBeenCalled()
    expect(mockSendGTMEvent).toHaveBeenCalledWith({
      event: 'image_upload_failure',
      fileSize: 10_200_000,
      fileType: 'image/png',
      errorCode: 'file-too-large'
    })
  })

  it('should accept files just under 10 MB', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)

    const onChange = vi.fn()
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')
    const justUnderLimit = new File(
      [PNG_FILE_BYTES, new ArrayBuffer(9_999_999 - PNG_FILE_BYTES.length)],
      'just-under.png',
      { type: 'image/png' }
    )
    Object.defineProperty(inputEl, 'files', { value: [justUnderLimit] })
    fireEvent.drop(inputEl)

    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(
      screen.queryByText(
        'File size exceeds the maximum allowed size (10 MB). Please choose a smaller file'
      )
    ).not.toBeInTheDocument()
  })

  it('should handle wrong file type error', async () => {
    const onChange = vi.fn()
    const setUploading = vi.fn()

    render(
      <MockedProvider>
        <ImageUpload
          onChange={onChange}
          setUploading={setUploading}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')

    const pdfFile = new File([new Blob(['file'])], 'document.pdf', {
      type: 'application/pdf'
    })

    Object.defineProperty(inputEl, 'files', {
      value: [pdfFile]
    })

    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
      expect(
        screen.getByText(
          'File type not accepted. Please upload one of the following: (PNG, JPG, GIF, SVG, HEIC, or WebP)'
        )
      ).toBeInTheDocument()
      expect(screen.getAllByTestId('AlertTriangleIcon')).toHaveLength(2)
    })

    expect(setUploading).toHaveBeenCalledWith(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('should reject a text file named like an image without uploading it', async () => {
    const onChange = vi.fn()
    const setUploading = vi.fn()
    const result = vi.fn(() => ({
      data: {
        createCloudflareUploadByFile: {
          id: 'uploadId',
          uploadUrl: 'uploadUrl',
          __typename: 'CloudflareImage'
        }
      }
    }))

    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE,
              variables: { journeyId: undefined }
            },
            result
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          setUploading={setUploading}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')
    const textFile = new File(['just some notes'], 'notes.png', {
      type: 'image/png'
    })
    Object.defineProperty(inputEl, 'files', { value: [textFile] })
    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
      expect(
        screen.getByText(
          'File type not accepted. Please upload one of the following: (PNG, JPG, GIF, SVG, HEIC, or WebP)'
        )
      ).toBeInTheDocument()
    })

    expect(result).not.toHaveBeenCalled()
    expect(setUploading).toHaveBeenCalledWith(false)
    expect(onChange).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(mockSendGTMEvent).toHaveBeenCalledWith({
        event: 'image_upload_failure',
        fileSize: textFile.size,
        fileType: 'image/png',
        errorCode: 'file-invalid-type',
        detectedFileType: 'text'
      })
    )
  })

  it('should report what a renamed non-image file really is', async () => {
    render(
      <MockedProvider>
        <ImageUpload onChange={vi.fn()} loading={false} />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')
    const pdfFile = new File(['%PDF-1.7\n'], 'scan.png', { type: 'image/png' })
    Object.defineProperty(inputEl, 'files', { value: [pdfFile] })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(mockSendGTMEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          fileType: 'image/png',
          errorCode: 'file-invalid-type',
          detectedFileType: 'pdf'
        })
      )
    )
  })

  it('should show an error when preparing the file fails unexpectedly', async () => {
    // The SVG loads but cannot be drawn: a plain Error, not a dropzone code
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        set src(_value: string) {
          setTimeout(() => this.onload?.())
        }
      }
    )
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null)
    const setUploading = vi.fn()
    const onChange = vi.fn()

    try {
      render(
        <MockedProvider>
          <ImageUpload
            onChange={onChange}
            setUploading={setUploading}
            loading={false}
            selectedBlock={imageBlock}
          />
        </MockedProvider>
      )

      const inputEl = screen.getByTestId('drop zone')
      const svgFile = new File(
        ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'],
        'logo.svg',
        { type: 'image/svg+xml' }
      )
      Object.defineProperty(inputEl, 'files', { value: [svgFile] })
      fireEvent.drop(inputEl)

      await waitFor(() => {
        expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
        expect(
          screen.getByText('Something went wrong, try again')
        ).toBeInTheDocument()
      })
      expect(setUploading).toHaveBeenCalledWith(false)
      expect(onChange).not.toHaveBeenCalled()
      await waitFor(() =>
        expect(mockSendGTMEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'image_upload_failure',
            errorCode: 'upload-prepare-failed'
          })
        )
      )
    } finally {
      getContext.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('should handle Cloudflare error response', async () => {
    const cfErrorResponse = {
      result: {
        id: 'uploadId'
      },
      errors: [
        {
          code: 5000,
          message: 'Upload failed'
        }
      ],
      messages: [],
      success: false
    }

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfErrorResponse)
    } as unknown as Response)

    const onChange = vi.fn()
    const setUploading = vi.fn()

    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          setUploading={setUploading}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')

    Object.defineProperty(inputEl, 'files', {
      value: [
        new File([PNG_FILE_BYTES], 'testFile.png', {
          type: 'image/png'
        })
      ]
    })

    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
      expect(
        screen.getByText('Something went wrong, try again')
      ).toBeInTheDocument()
      expect(screen.getAllByTestId('AlertTriangleIcon')).toHaveLength(2)
    })

    expect(setUploading).toHaveBeenCalledWith(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('should clear error when retrying with valid file after error', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)

    const onChange = vi.fn()
    const setUploading = vi.fn()

    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE
            },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          setUploading={setUploading}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')

    const largeFile = new File([new ArrayBuffer(11000000)], 'large-image.png', {
      type: 'image/png'
    })

    Object.defineProperty(inputEl, 'files', {
      value: [largeFile],
      configurable: true
    })

    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
      expect(
        screen.getByText(
          'File size exceeds the maximum allowed size (10 MB). Please choose a smaller file'
        )
      ).toBeInTheDocument()
    })

    const validFile = new File([PNG_FILE_BYTES], 'valid-image.png', {
      type: 'image/png'
    })

    Object.defineProperty(inputEl, 'files', {
      value: [validFile],
      configurable: true
    })

    fireEvent.drop(inputEl)

    await waitFor(() => {
      expect(screen.queryByText('Upload Failed!')).not.toBeInTheDocument()
      expect(
        screen.queryByText(
          'File size exceeds the maximum allowed size (10 MB). Please choose a smaller file'
        )
      ).not.toBeInTheDocument()
      expect(screen.getByText('Upload Successful!')).toBeInTheDocument()
    })

    expect(onChange).toHaveBeenCalledWith({
      src: 'https://imagedelivery.net/cloudflare-key/uploadId/public',
      scale: 100,
      focalLeft: 50,
      focalTop: 50
    })
  })

  it('should clear a failed upload when another block is selected', async () => {
    const { rerender } = render(
      <MockedProvider mocks={[]}>
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [
        new File([new ArrayBuffer(11000000)], 'large-image.png', {
          type: 'image/png'
        })
      ]
    })
    fireEvent.drop(inputEl)
    await waitFor(() =>
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
    )

    rerender(
      <MockedProvider mocks={[]}>
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={{ ...imageBlock, id: 'otherImageBlockId' }}
        />
      </MockedProvider>
    )

    await waitFor(() =>
      expect(screen.queryByText('Upload Failed!')).not.toBeInTheDocument()
    )
    expect(
      screen.queryByText('Something went wrong, try again')
    ).not.toBeInTheDocument()
  })

  it('should clear the last error as soon as another upload starts', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network'))
    const uploadUrlResult = {
      data: {
        createCloudflareUploadByFile: {
          id: 'uploadId',
          uploadUrl: 'https://upload.imagedelivery.net/uploadId',
          userId: 'userId',
          __typename: 'CloudflareImage'
        }
      }
    }

    render(
      <MockedProvider
        mocks={[
          {
            request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
            result: uploadUrlResult
          },
          {
            // The retry's upload URL never arrives within the test
            request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
            result: uploadUrlResult,
            delay: 60000
          }
        ]}
      >
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [new File([PNG_FILE_BYTES], 'first.png', { type: 'image/png' })],
      configurable: true
    })
    fireEvent.drop(inputEl)
    await waitFor(() =>
      expect(
        screen.getByText('Something went wrong, try again')
      ).toBeInTheDocument()
    )

    Object.defineProperty(inputEl, 'files', {
      value: [new File([PNG_FILE_BYTES], 'second.png', { type: 'image/png' })],
      configurable: true
    })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(
        screen.queryByText('Something went wrong, try again')
      ).not.toBeInTheDocument()
    )
    expect(screen.queryByText('Upload Failed!')).not.toBeInTheDocument()
  })

  it('should keep a failed upload visible after an earlier success times out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => await Promise.resolve(cfResponse)
      } as unknown as Response)
      mockFetch.mockRejectedValueOnce(new Error('network'))
      const uploadMock = {
        request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
        result: {
          data: {
            createCloudflareUploadByFile: {
              id: 'uploadId',
              uploadUrl: 'https://upload.imagedelivery.net/uploadId',
              userId: 'userId',
              __typename: 'CloudflareImage'
            }
          }
        }
      }
      const onChange = vi.fn()

      render(
        <MockedProvider mocks={[uploadMock, uploadMock]}>
          <ImageUpload
            onChange={onChange}
            loading={false}
            selectedBlock={imageBlock}
          />
        </MockedProvider>
      )
      const inputEl = screen.getByTestId('drop zone')
      Object.defineProperty(inputEl, 'files', {
        value: [new File([PNG_FILE_BYTES], 'first.png', { type: 'image/png' })],
        configurable: true
      })
      fireEvent.drop(inputEl)
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))

      // The second upload fails with no error code, before the first
      // success's four-second reset fires
      Object.defineProperty(inputEl, 'files', {
        value: [
          new File([PNG_FILE_BYTES], 'second.png', { type: 'image/png' })
        ],
        configurable: true
      })
      fireEvent.drop(inputEl)
      await waitFor(() =>
        expect(
          screen.getByText('Something went wrong, try again')
        ).toBeInTheDocument()
      )

      vi.advanceTimersByTime(5000)

      await waitFor(() =>
        expect(
          screen.getByText('Something went wrong, try again')
        ).toBeInTheDocument()
      )
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('should ignore a drop while the previous one is still uploading', async () => {
    mockFetch.mockClear()
    let finishUpload: (() => void) | undefined
    mockFetch.mockImplementationOnce(
      async () =>
        await new Promise((resolve) => {
          finishUpload = () =>
            resolve({
              ok: true,
              json: async () => await Promise.resolve(cfResponse)
            } as unknown as Response)
        })
    )
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)
    const result = vi.fn(() => ({
      data: {
        createCloudflareUploadByFile: {
          id: 'uploadId',
          uploadUrl: 'https://upload.imagedelivery.net/uploadId',
          userId: 'userId',
          __typename: 'CloudflareImage' as const
        }
      }
    }))
    const uploadMock = {
      request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
      result
    }
    const onChange = vi.fn()

    render(
      <MockedProvider mocks={[uploadMock, uploadMock]}>
        <ImageUpload
          onChange={onChange}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [new File([PNG_FILE_BYTES], 'testFile.png', { type: 'image/png' })]
    })

    fireEvent.drop(inputEl)
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
    fireEvent.drop(inputEl)
    // Give the second drop time to reach the handler
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(result).toHaveBeenCalledTimes(1)

    finishUpload?.()
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(mockFetch).toHaveBeenCalledTimes(1)

    // The guard clears once the first upload settles
    fireEvent.drop(inputEl)
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
    expect(result).toHaveBeenCalledTimes(2)
  })

  it('should accept a drop while a rejected file is still being labelled', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)
    const onChange = vi.fn()

    render(
      <MockedProvider
        mocks={[
          {
            request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={onChange}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )

    // Reading the rejected video's contents for the failure event never ends
    const video = new File(['not an image'], 'clip.mp4', { type: 'video/mp4' })
    vi.spyOn(video, 'slice').mockReturnValue({
      arrayBuffer: async () => await new Promise<ArrayBuffer>(() => undefined)
    } as unknown as Blob)
    let droppedFiles = [video]
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', { get: () => droppedFiles })

    fireEvent.drop(inputEl)
    await waitFor(() =>
      expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
    )

    droppedFiles = [
      new File([PNG_FILE_BYTES], 'testFile.png', { type: 'image/png' })
    ]
    fireEvent.drop(inputEl)
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  })

  it('should send image_upload_success GTM event on successful upload', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfResponse)
    } as unknown as Response)

    render(
      <MockedProvider
        mocks={[
          {
            request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [new File([PNG_FILE_BYTES], 'testFile.png', { type: 'image/png' })]
    })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(mockSendGTMEvent).toHaveBeenCalledWith({
        event: 'image_upload_success',
        fileSize: expect.any(Number),
        fileType: 'image/png'
      })
    )
  })

  it('should send image_upload_failure GTM event on rejected file', async () => {
    render(
      <MockedProvider>
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    const largeFile = new File([new ArrayBuffer(11000000)], 'large.png', {
      type: 'image/png'
    })
    Object.defineProperty(inputEl, 'files', { value: [largeFile] })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(mockSendGTMEvent).toHaveBeenCalledWith({
        event: 'image_upload_failure',
        fileSize: 11000000,
        fileType: 'image/png',
        errorCode: 'file-too-large'
      })
    )
  })

  it('should send image_upload_failure GTM event on Cloudflare error', async () => {
    const cfErrorResponse = {
      result: { id: 'uploadId' },
      errors: [{ code: 5000, message: 'Upload failed' }],
      messages: [],
      success: false
    }
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => await Promise.resolve(cfErrorResponse)
    } as unknown as Response)

    render(
      <MockedProvider
        mocks={[
          {
            request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [new File([PNG_FILE_BYTES], 'testFile.png', { type: 'image/png' })]
    })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(mockSendGTMEvent).toHaveBeenCalledWith({
        event: 'image_upload_failure',
        fileSize: expect.any(Number),
        fileType: 'image/png',
        errorCode: '5000'
      })
    )
  })

  it('should send image_upload_failure GTM event with upload-exception when fetch throws', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network'))

    render(
      <MockedProvider
        mocks={[
          {
            request: { query: CREATE_CLOUDFLARE_UPLOAD_BY_FILE },
            result: {
              data: {
                createCloudflareUploadByFile: {
                  id: 'uploadId',
                  uploadUrl: 'https://upload.imagedelivery.net/uploadId',
                  userId: 'userId',
                  __typename: 'CloudflareImage'
                }
              }
            }
          }
        ]}
      >
        <ImageUpload
          onChange={vi.fn()}
          loading={false}
          selectedBlock={imageBlock}
        />
      </MockedProvider>
    )
    const inputEl = screen.getByTestId('drop zone')
    Object.defineProperty(inputEl, 'files', {
      value: [new File([PNG_FILE_BYTES], 'testFile.png', { type: 'image/png' })]
    })
    fireEvent.drop(inputEl)

    await waitFor(() =>
      expect(mockSendGTMEvent).toHaveBeenCalledWith({
        event: 'image_upload_failure',
        fileSize: expect.any(Number),
        fileType: 'image/png',
        errorCode: 'upload-exception'
      })
    )
    expect(screen.getByText('Upload Failed!')).toBeInTheDocument()
    expect(
      screen.getByText('Something went wrong, try again')
    ).toBeInTheDocument()
  })
})

import { ErrorCode } from 'react-dropzone'

import { MAX_IMAGE_UPLOAD_BYTES } from '../useImageUpload/constants'

import {
  ImageUploadFileError,
  SVG_RASTER_LONGEST_EDGE,
  describeFileContents,
  detectImageType,
  prepareImageUpload
} from './prepareImageUpload'
import { JPEG_FILE_BYTES, PNG_FILE_BYTES } from './prepareImageUpload.mock'

function binaryFile(
  bytes: Uint8Array | number[],
  name: string,
  type: string
): File {
  return new File([new Uint8Array(bytes)], name, { type })
}

function textFile(text: string, name: string, type: string): File {
  return new File([text], name, { type })
}

function asciiBytes(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0))
}

// An ISO-BMFF ftyp box with its size filled in
function ftypBox(
  majorBrand: string,
  compatibleBrands: string[] = []
): number[] {
  const body = asciiBytes(
    `ftyp${majorBrand}\0\0\0\0${compatibleBrands.join('')}`
  )
  const size = body.length + 4
  return [
    size >>> 24,
    (size >>> 16) & 0xff,
    (size >>> 8) & 0xff,
    size & 0xff,
    ...body
  ]
}

describe('prepareImageUpload', () => {
  describe('detectImageType', () => {
    it('should detect raster images by their signature', async () => {
      expect(
        await detectImageType(binaryFile(PNG_FILE_BYTES, 'a.png', 'image/png'))
      ).toBe('png')
      expect(
        await detectImageType(
          binaryFile(JPEG_FILE_BYTES, 'a.jpg', 'image/jpeg')
        )
      ).toBe('jpeg')
      expect(
        await detectImageType(
          binaryFile(asciiBytes('GIF89a'), 'a.gif', 'image/gif')
        )
      ).toBe('gif')
      expect(
        await detectImageType(
          binaryFile(ftypBox('heic'), 'a.heic', 'image/heic')
        )
      ).toBe('heif')
      expect(
        await detectImageType(
          binaryFile(ftypBox('mif1'), 'a.heif', 'image/heif')
        )
      ).toBe('heif')
      expect(
        await detectImageType(
          binaryFile(ftypBox('heic', ['mif1', 'heic']), 'a.heic', 'image/heic')
        )
      ).toBe('heif')
      expect(
        await detectImageType(
          binaryFile(
            [...asciiBytes('RIFF'), 0x24, 0, 0, 0, ...asciiBytes('WEBP')],
            'a.webp',
            'image/webp'
          )
        )
      ).toBe('webp')
    })

    it('should detect an SVG with a prolog and comments', async () => {
      const svg = `<?xml version="1.0"?>
        <!-- logo -->
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>`
      expect(
        await detectImageType(textFile(svg, 'a.svg', 'image/svg+xml'))
      ).toBe('svg')
    })

    it('should not detect a text file named like an image', async () => {
      expect(
        await detectImageType(textFile('hello world', 'a.png', 'image/png'))
      ).toBeUndefined()
      expect(
        await detectImageType(
          textFile('not <svg> at all', 'a.svg', 'image/svg+xml')
        )
      ).toBeUndefined()
    })

    it('should not detect other RIFF or ISO-BMFF files', async () => {
      expect(
        await detectImageType(
          binaryFile(
            [...asciiBytes('RIFF'), 0x24, 0, 0, 0, ...asciiBytes('WAVE')],
            'a.webp',
            'image/webp'
          )
        )
      ).toBeUndefined()
      expect(
        await detectImageType(
          binaryFile(ftypBox('isom'), 'a.heic', 'image/heic')
        )
      ).toBeUndefined()
    })

    it('should not detect an AVIF listed as a compatible brand', async () => {
      expect(
        await detectImageType(
          binaryFile(
            ftypBox('mif1', ['mif1', 'avif', 'miaf']),
            'a.heic',
            'image/heic'
          )
        )
      ).toBeUndefined()
    })

    it('should not detect an AVIF listed after many compatible brands', async () => {
      // Puts the 'avif' brand at byte 64, past what a 64-byte read would see
      const brands = [
        'mif1',
        'miaf',
        'MA1B',
        'MA1A',
        'heic',
        'heix',
        'hevc',
        'hevx',
        'heim',
        'heis',
        'msf1',
        'mif2',
        'avif'
      ]
      expect(
        await detectImageType(
          binaryFile(ftypBox('mif1', brands), 'a.heif', 'image/heif')
        )
      ).toBeUndefined()
    })

    it('should not detect a HEIF whose ftyp box is cut off', async () => {
      const box = ftypBox('mif1', ['mif1', 'heic'])
      expect(
        await detectImageType(
          binaryFile(box.slice(0, box.length - 4), 'a.heif', 'image/heif')
        )
      ).toBeUndefined()
    })

    it('should not detect well-formed XML that is not an SVG', async () => {
      expect(
        await detectImageType(
          textFile('<html><body/></html>', 'a.svg', 'image/svg+xml')
        )
      ).toBeUndefined()
    })
  })

  describe('describeFileContents', () => {
    it('should not read a file over the upload limit as text', async () => {
      const file = textFile(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>',
        'huge.svg',
        'image/svg+xml'
      )
      Object.defineProperty(file, 'size', {
        value: MAX_IMAGE_UPLOAD_BYTES + 1
      })
      const text = vi.spyOn(file, 'text')

      expect(await describeFileContents(file)).toBe('text')
      expect(text).not.toHaveBeenCalled()
      // Upload detection still reads it: it decides what can be uploaded
      expect(await detectImageType(file)).toBe('svg')
    })

    it.each([
      ['an accepted image', PNG_FILE_BYTES, 'png'],
      ['a PDF', asciiBytes('%PDF-1.7\n'), 'pdf'],
      ['a ZIP or Office document', [0x50, 0x4b, 0x03, 0x04, 0x14], 'zip'],
      ['an AVIF', ftypBox('avif'), 'avif'],
      [
        'an AVIF under a HEIF major brand',
        ftypBox('mif1', ['mif1', 'avif', 'miaf']),
        'avif'
      ],
      ['an MP4', ftypBox('isom'), 'mp4'],
      [
        'a WAV',
        [...asciiBytes('RIFF'), 0, 0, 0, 0, ...asciiBytes('WAVE')],
        'wav'
      ],
      ['an MP3', asciiBytes('ID3\u0004'), 'mp3'],
      ['a TIFF', [0x49, 0x49, 0x2a, 0x00], 'tiff'],
      ['a Photoshop file', asciiBytes('8BPS'), 'psd'],
      ['binary data', [0x00, 0x13, 0x37, 0x00, 0xfe], 'unknown']
    ])('should identify %s', async (_label, bytes, expected) => {
      expect(
        await describeFileContents(binaryFile(bytes, 'file.png', 'image/png'))
      ).toBe(expected)
    })

    it('should identify text and HTML', async () => {
      expect(
        await describeFileContents(
          textFile('Meeting notes — café', 'notes.png', 'image/png')
        )
      ).toBe('text')
      expect(
        await describeFileContents(
          textFile('<!DOCTYPE html><html></html>', 'page.png', 'image/png')
        )
      ).toBe('html')
    })

    it('should identify an empty file', async () => {
      expect(
        await describeFileContents(textFile('', 'empty.png', 'image/png'))
      ).toBe('empty')
    })
  })

  it('should return raster images unchanged', async () => {
    const file = binaryFile(PNG_FILE_BYTES, 'photo.png', 'image/png')
    expect(await prepareImageUpload(file)).toBe(file)
  })

  it('should reject a text file with an image extension', async () => {
    const error = await prepareImageUpload(
      textFile('just some text', 'notes.jpg', 'image/jpeg')
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ImageUploadFileError)
    expect((error as ImageUploadFileError).code).toBe(ErrorCode.FileInvalidType)
  })

  describe('svg', () => {
    let drawnSvg: Blob | undefined
    let drawImage: ReturnType<typeof vi.fn>
    let pngSize: number
    let imageLoads: boolean

    beforeEach(() => {
      drawnSvg = undefined
      pngSize = 100
      imageLoads = true
      drawImage = vi.fn()

      vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
        drawnSvg = blob as Blob
        return 'blob:svg'
      })
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
      vi.stubGlobal(
        'Image',
        class {
          onload: (() => void) | null = null
          onerror: (() => void) | null = null
          set src(_value: string) {
            setTimeout(() => (imageLoads ? this.onload : this.onerror)?.())
          }
        }
      )
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage
      } as unknown as CanvasRenderingContext2D)
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
        function (callback) {
          callback(new Blob([new Uint8Array(pngSize)], { type: 'image/png' }))
        }
      )
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('should rasterize an SVG to a PNG at the raster size', async () => {
      const file = textFile(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>',
        'logo.svg',
        'image/svg+xml'
      )

      const result = await prepareImageUpload(file)

      expect(result.name).toBe('logo.png')
      expect(result.type).toBe('image/png')
      expect(drawImage).toHaveBeenCalledWith(
        expect.anything(),
        0,
        0,
        SVG_RASTER_LONGEST_EDGE,
        SVG_RASTER_LONGEST_EDGE / 2
      )
      const markup = await drawnSvg?.text()
      expect(markup).toContain(`width="${SVG_RASTER_LONGEST_EDGE}"`)
      expect(markup).toContain(`height="${SVG_RASTER_LONGEST_EDGE / 2}"`)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:svg')
    })

    it('should add a viewBox from width and height so the drawing scales', async () => {
      const file = textFile(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24px" height="48"/>',
        'icon.svg',
        'image/svg+xml'
      )

      await prepareImageUpload(file)

      expect(await drawnSvg?.text()).toContain('viewBox="0 0 24 48"')
      expect(drawImage).toHaveBeenCalledWith(
        expect.anything(),
        0,
        0,
        SVG_RASTER_LONGEST_EDGE / 2,
        SVG_RASTER_LONGEST_EDGE
      )
    })

    it('should convert physical units to pixels for the viewBox', async () => {
      const file = textFile(
        '<svg xmlns="http://www.w3.org/2000/svg" width="2cm" height="4cm"/>',
        'print.svg',
        'image/svg+xml'
      )

      await prepareImageUpload(file)

      const viewBox = /viewBox="([^"]+)"/
        .exec((await drawnSvg?.text()) ?? '')?.[1]
        .split(' ')
        .map(Number)
      expect(viewBox?.[0]).toBe(0)
      expect(viewBox?.[1]).toBe(0)
      expect(viewBox?.[2]).toBeCloseTo(75.59, 2)
      expect(viewBox?.[3]).toBeCloseTo(151.18, 2)
      expect(drawImage).toHaveBeenCalledWith(
        expect.anything(),
        0,
        0,
        SVG_RASTER_LONGEST_EDGE / 2,
        SVG_RASTER_LONGEST_EDGE
      )
    })

    describe('viewport sizing', () => {
      // Rasterizes an <svg> with the given attributes and returns the PNG size
      // and the root attributes of the SVG markup that was drawn.
      async function rasterize(attributes: string): Promise<{
        width: number
        height: number
        svg: Element
      }> {
        await prepareImageUpload(
          textFile(
            `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}/>`,
            'art.svg',
            'image/svg+xml'
          )
        )
        const [, , , width, height] = drawImage.mock.calls[0]
        const svg = new DOMParser().parseFromString(
          (await drawnSvg?.text()) ?? '',
          'image/svg+xml'
        ).documentElement
        return { width, height, svg }
      }

      it('should size by width and height when they differ from the viewBox', async () => {
        const { width, height, svg } = await rasterize(
          'width="200" height="100" viewBox="0 0 100 100" preserveAspectRatio="xMinYMid meet"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE,
          SVG_RASTER_LONGEST_EDGE / 2
        ])
        expect(svg.getAttribute('width')).toBe(String(SVG_RASTER_LONGEST_EDGE))
        expect(svg.getAttribute('height')).toBe(
          String(SVG_RASTER_LONGEST_EDGE / 2)
        )
        // The browser letterboxes the content within the viewport
        expect(svg.getAttribute('viewBox')).toBe('0 0 100 100')
        expect(svg.getAttribute('preserveAspectRatio')).toBe('xMinYMid meet')
      })

      it('should size by width and height written with an exponent', async () => {
        const { width, height, svg } = await rasterize(
          'width="2e2" height="1E+2" viewBox="0 0 100 100"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE,
          SVG_RASTER_LONGEST_EDGE / 2
        ])
        expect(svg.getAttribute('viewBox')).toBe('0 0 100 100')
      })

      it('should size by physical-unit width and height over the viewBox', async () => {
        const { width, height, svg } = await rasterize(
          'width="1in" height="2in" viewBox="0 0 300 100"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE / 2,
          SVG_RASTER_LONGEST_EDGE
        ])
        expect(svg.getAttribute('viewBox')).toBe('0 0 300 100')
      })

      it('should infer a missing height from the viewBox proportions', async () => {
        const { width, height, svg } = await rasterize(
          'width="50" viewBox="0 0 400 100"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE,
          SVG_RASTER_LONGEST_EDGE / 4
        ])
        expect(svg.getAttribute('viewBox')).toBe('0 0 400 100')
      })

      it('should infer a missing width from the viewBox proportions', async () => {
        const { width, height } = await rasterize(
          'height="3cm" viewBox="0 0 100 400"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE / 4,
          SVG_RASTER_LONGEST_EDGE
        ])
      })

      it('should size by the viewBox when width and height are missing', async () => {
        const { width, height, svg } = await rasterize('viewBox="0 0 100 300"')

        expect([width, height]).toEqual([
          Math.round(SVG_RASTER_LONGEST_EDGE / 3),
          SVG_RASTER_LONGEST_EDGE
        ])
        expect(svg.getAttribute('viewBox')).toBe('0 0 100 300')
      })

      it('should treat percentage and relative lengths as missing', async () => {
        expect(
          await rasterize('width="100%" height="50" viewBox="0 0 400 100"')
        ).toMatchObject({
          width: SVG_RASTER_LONGEST_EDGE,
          height: SVG_RASTER_LONGEST_EDGE / 4
        })
      })

      it('should size by the viewBox when no length is usable', async () => {
        const { width, height } = await rasterize(
          'width="50%" height="2em" viewBox="0 0 100 200"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE / 2,
          SVG_RASTER_LONGEST_EDGE
        ])
      })

      it('should fall back to the browser default size without a viewBox', async () => {
        const { width, height, svg } = await rasterize(
          'width="100%" height="auto"'
        )

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE,
          SVG_RASTER_LONGEST_EDGE / 2
        ])
        expect(svg.getAttribute('viewBox')).toBe('0 0 300 150')
      })

      it('should use the default height for a width-only SVG without a viewBox', async () => {
        const { width, height, svg } = await rasterize('width="600"')

        expect([width, height]).toEqual([
          SVG_RASTER_LONGEST_EDGE,
          SVG_RASTER_LONGEST_EDGE / 4
        ])
        expect(svg.getAttribute('viewBox')).toBe('0 0 600 150')
      })
    })

    it('should reject an SVG the browser cannot render', async () => {
      imageLoads = false
      const file = textFile(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>',
        'broken.svg',
        'image/svg+xml'
      )

      await expect(prepareImageUpload(file)).rejects.toMatchObject({
        code: ErrorCode.FileInvalidType
      })
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:svg')
    })

    it('should reject an SVG whose PNG exceeds the upload limit', async () => {
      pngSize = 10_000_001
      const file = textFile(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>',
        'huge.svg',
        'image/svg+xml'
      )

      await expect(prepareImageUpload(file)).rejects.toMatchObject({
        code: ErrorCode.FileTooLarge
      })
    })
  })
})

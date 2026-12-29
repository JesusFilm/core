export interface Mp4Metadata {
  /** Seconds, 0 when the container does not state it */
  duration: number
  width: number
  height: number
  videoCodec: string | null
}

const MAX_MOOV_SIZE = 128 * 1024 * 1024
const UINT32_MAX = 0xffffffff

interface BoxHeader {
  type: string
  headerSize: number
  /** Includes the header */
  size: number
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  )
}

function readBoxHeader(
  view: DataView,
  offset: number,
  available: number
): BoxHeader | null {
  if (view.byteLength - offset < 8) return null

  const type = readFourCC(view, offset + 4)
  const size = view.getUint32(offset)
  let header: BoxHeader = { type, headerSize: 8, size }

  // A size of 0 runs to the end; a size of 1 is followed by a 64-bit size.
  if (size === 0) header = { type, headerSize: 8, size: available }
  if (size === 1) {
    if (view.byteLength - offset < 16) return null
    header = {
      type,
      headerSize: 16,
      size: Number(view.getBigUint64(offset + 8))
    }
  }

  if (header.size < header.headerSize || header.size > available) return null
  return header
}

function findBoxes(parent: DataView, type: string): DataView[] {
  const boxes: DataView[] = []
  let offset = 0

  while (offset < parent.byteLength) {
    const header = readBoxHeader(parent, offset, parent.byteLength - offset)
    if (header == null) break

    if (header.type === type) {
      boxes.push(
        new DataView(
          parent.buffer,
          parent.byteOffset + offset + header.headerSize,
          header.size - header.headerSize
        )
      )
    }
    offset += header.size
  }

  return boxes
}

function findBox(parent: DataView, path: string[]): DataView | null {
  return path.reduce<DataView | null>(
    (current, type) =>
      current == null ? null : (findBoxes(current, type)[0] ?? null),
    parent
  )
}

// Walks top-level boxes by header only, so media data is never loaded.
async function readMoov(file: File): Promise<DataView | null> {
  let offset = 0

  while (offset < file.size) {
    const view = new DataView(
      await file.slice(offset, offset + 16).arrayBuffer()
    )
    const header = readBoxHeader(view, 0, file.size - offset)
    if (header == null) return null

    if (header.type === 'moov') {
      if (header.size > MAX_MOOV_SIZE) return null
      return new DataView(
        await file
          .slice(offset + header.headerSize, offset + header.size)
          .arrayBuffer()
      )
    }
    offset += header.size
  }

  return null
}

function readDuration(moov: DataView): number {
  const mvhd = findBox(moov, ['mvhd'])
  if (mvhd == null) return 0

  const isVersion1 = mvhd.getUint8(0) === 1
  const timescale = mvhd.getUint32(isVersion1 ? 20 : 12)
  if (timescale === 0) return 0

  if (isVersion1) {
    const duration = mvhd.getBigUint64(24)
    return duration > BigInt(Number.MAX_SAFE_INTEGER)
      ? 0
      : Number(duration) / timescale
  }

  const duration = mvhd.getUint32(16)
  return duration === UINT32_MAX ? 0 : duration / timescale
}

function readDimensions(track: DataView): { width: number; height: number } {
  const tkhd = findBox(track, ['tkhd'])
  if (tkhd == null) return { width: 0, height: 0 }

  const matrixOffset = tkhd.getUint8(0) === 1 ? 52 : 40
  const isRotatedSideways =
    tkhd.getInt32(matrixOffset) === 0 && tkhd.getInt32(matrixOffset + 16) === 0
  // Stored as 16.16 fixed point, before rotation is applied.
  const width = Math.round(tkhd.getUint32(matrixOffset + 36) / 0x10000)
  const height = Math.round(tkhd.getUint32(matrixOffset + 40) / 0x10000)

  return isRotatedSideways
    ? { width: height, height: width }
    : { width, height }
}

function isVideoTrack(track: DataView): boolean {
  const hdlr = findBox(track, ['mdia', 'hdlr'])
  return hdlr != null && readFourCC(hdlr, 8) === 'vide'
}

function readCodec(track: DataView): string | null {
  const stsd = findBox(track, ['mdia', 'minf', 'stbl', 'stsd'])
  return stsd == null || stsd.byteLength < 16 ? null : readFourCC(stsd, 12)
}

/**
 * Reads video metadata from an MP4 or QuickTime container without decoding it.
 * Resolves to null when the file is not one, or is malformed.
 */
export async function readMp4Metadata(file: File): Promise<Mp4Metadata | null> {
  try {
    const moov = await readMoov(file)
    if (moov == null) return null

    const duration = readDuration(moov)
    const videoTrack = findBoxes(moov, 'trak').find(isVideoTrack)
    if (videoTrack == null) {
      return { duration, width: 0, height: 0, videoCodec: null }
    }

    return {
      duration,
      ...readDimensions(videoTrack),
      videoCodec: readCodec(videoTrack)
    }
  } catch (error) {
    // RangeError: a box too short for its fields. DOMException: unreadable file.
    if (error instanceof RangeError || error instanceof DOMException)
      return null
    throw error
  }
}

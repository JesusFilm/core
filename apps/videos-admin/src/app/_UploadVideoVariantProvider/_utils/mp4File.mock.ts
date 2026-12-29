const HEVC_FOURCC = 'hvc1'
const IDENTITY_MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]
const ROTATED_90_MATRIX = [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000]

function uint32(...values: number[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(values.length * 4)
  const view = new DataView(bytes.buffer)
  values.forEach((value, index) => view.setInt32(index * 4, value))
  return bytes
}

export function text(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array([...value].map((character) => character.charCodeAt(0)))
}

function concat(
  parts: Array<Uint8Array<ArrayBuffer>>
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0)
  )
  let offset = 0
  parts.forEach((part) => {
    bytes.set(part, offset)
    offset += part.length
  })
  return bytes
}

export function box(
  type: string,
  ...children: Array<Uint8Array<ArrayBuffer>>
): Uint8Array<ArrayBuffer> {
  const body = concat(children)
  return concat([uint32(body.length + 8), text(type), body])
}

function track({
  handler,
  codec,
  width,
  height,
  rotated = false
}: {
  handler: 'vide' | 'soun'
  codec: string
  width: number
  height: number
  rotated?: boolean
}): Uint8Array<ArrayBuffer> {
  return box(
    'trak',
    box(
      'tkhd',
      uint32(0, 0, 0, 1, 0, 5000, 0, 0, 0, 0),
      uint32(...(rotated ? ROTATED_90_MATRIX : IDENTITY_MATRIX)),
      uint32(width * 0x10000, height * 0x10000)
    ),
    box(
      'mdia',
      box('hdlr', uint32(0, 0), text(handler), uint32(0, 0, 0, 0)),
      box(
        'minf',
        box('stbl', box('stsd', uint32(0, 1), box(codec, uint32(0, 1))))
      )
    )
  )
}

export function mp4File({
  name = 'test.mp4',
  durationMs = 5000,
  width = 1280,
  height = 720,
  rotated,
  videoTrack = true
}: {
  name?: string
  durationMs?: number
  width?: number
  height?: number
  rotated?: boolean
  videoTrack?: boolean
} = {}): File {
  const tracks = [
    track({ handler: 'soun', codec: 'mp4a', width: 0, height: 0 }),
    ...(videoTrack
      ? [track({ handler: 'vide', codec: HEVC_FOURCC, width, height, rotated })]
      : [])
  ]

  return new File(
    [
      box('ftyp', text('isom')),
      box('mdat', new Uint8Array(64)),
      box('moov', box('mvhd', uint32(0, 0, 0, 1000, durationMs)), ...tracks)
    ],
    name,
    { type: 'video/mp4' }
  )
}

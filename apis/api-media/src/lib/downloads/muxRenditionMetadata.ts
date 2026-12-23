export interface MuxRenditionMetadataSource {
  filesize?: string | null
  height?: number | null
  width?: number | null
  bitrate?: number | null
}

/**
 * Mux can mark a static rendition file as `ready` before its filesize/bitrate
 * have propagated. Persisting those as 0 would silently serve broken download
 * metadata, so treat a `ready` file without usable metadata as not-yet-ready.
 */
export function hasValidRenditionMetadata(
  file: MuxRenditionMetadataSource
): boolean {
  const size = file.filesize ? parseInt(file.filesize) : 0
  const bitrate = file.bitrate ?? 0
  return size > 0 && bitrate > 0
}

/** The Download fields a Mux static rendition supplies. */
export function mapMuxRenditionToDownloadMetadata(
  file: MuxRenditionMetadataSource
): { size: number; height: number; width: number; bitrate: number } {
  return {
    size: file.filesize ? parseInt(file.filesize) : 0,
    height: file.height ?? 0,
    width: file.width ?? 0,
    bitrate: file.bitrate ?? 0
  }
}

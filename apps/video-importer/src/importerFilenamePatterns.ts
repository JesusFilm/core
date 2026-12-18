export const VIDEO_FILENAME_REGEX =
  /^([^.]+?)---([^.]+?)---([^-]+)---([^-]+)(?:---([^-]+))?\.mp4$/

export const SUBTITLE_FILENAME_REGEX =
  /^(?<videoId>[^.]+?)---(?<editionName>[^.]+?)---(?<rawLanguageId>[^-]+)(?:---(?<extraField>[^-]+))?\.(?<fileExtension>srt|vtt)$/

export const AUDIO_PREVIEW_FILENAME_REGEX = /^([^.]+)\.aac$/

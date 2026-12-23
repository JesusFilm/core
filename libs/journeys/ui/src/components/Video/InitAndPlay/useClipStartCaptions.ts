import { useEffect } from 'react'

import VideoJsPlayer from '../utils/videoJsTypes'

/** Hide a carried-over cue only while paused at the beginning of a Mux clip. */
export function useClipStartCaptions(
  player: VideoJsPlayer | undefined,
  startAt: number,
  enabled: boolean
): void {
  useEffect(() => {
    if (!enabled || player == null) return
    const tracks = player.textTracks?.()
    if (tracks == null) return
    const observedTracks = new Set<TextTrack>()
    const suppressedCues = new Map<VTTCue, string>()

    const restoreCues = (): boolean => {
      const changed = suppressedCues.size > 0
      suppressedCues.forEach((text, cue) => {
        cue.text = text
      })
      suppressedCues.clear()
      return changed
    }

    const updateCaptions = (): void => {
      const pausedAtStart =
        player.paused() && (player.currentTime() ?? 0) <= startAt
      let changed = false
      if (!pausedAtStart) {
        changed = restoreCues()
      } else {
        for (let index = 0; index < tracks.length; index++) {
          const track = tracks[index]
          if (track.kind !== 'captions' && track.kind !== 'subtitles') continue
          if (!observedTracks.has(track)) {
            observedTracks.add(track)
            track.addEventListener('cuechange', updateCaptions)
            track.addEventListener('loadeddata', updateCaptions)
          }
          for (
            let cueIndex = 0;
            cueIndex < (track.cues?.length ?? 0);
            cueIndex++
          ) {
            const cue = track.cues![cueIndex] as VTTCue
            if (
              cue.startTime < startAt &&
              cue.endTime > startAt &&
              !suppressedCues.has(cue)
            ) {
              suppressedCues.set(cue, cue.text)
              cue.text = ''
              changed = true
            }
          }
        }
      }
      // Refresh video.js's HTML captions too. Native captions observe cue.text.
      if (changed) player.trigger('texttrackchange')
    }

    const events = [
      'play',
      'playing',
      'pause',
      'seeked',
      'timeupdate',
      'texttrackchange'
    ]
    player.on(events, updateCaptions)
    tracks.addEventListener('addtrack', updateCaptions)
    tracks.addEventListener('change', updateCaptions)
    updateCaptions()
    return () => {
      player.off(events, updateCaptions)
      tracks.removeEventListener('addtrack', updateCaptions)
      tracks.removeEventListener('change', updateCaptions)
      observedTracks.forEach((track) => {
        track.removeEventListener('cuechange', updateCaptions)
        track.removeEventListener('loadeddata', updateCaptions)
      })
      if (restoreCues() && !player.isDisposed())
        player.trigger('texttrackchange')
    }
  }, [player, startAt, enabled])
}

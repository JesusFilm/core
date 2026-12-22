import { useEffect, useState } from 'react'

import { getMuxClipStart } from '../utils/getMuxClipStart'

interface ClipStart {
  key: string
  start: number
  failed: boolean
}

export function useMuxClipStart(
  playbackId: string | undefined,
  startAt: number,
  endAt: number
): { start: number; ready: boolean; failed: boolean; retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const key = `${playbackId}:${startAt}:${endAt}:${attempt}`
  const [result, setResult] = useState<ClipStart>()
  const needsOffset = playbackId != null && startAt > 0

  useEffect(() => {
    if (!needsOffset || playbackId == null) return
    const controller = new AbortController()
    void getMuxClipStart(playbackId, startAt, endAt, controller.signal)
      .then((start) => {
        if (!controller.signal.aborted) setResult({ key, start, failed: false })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ key, start: 0, failed: true })
      })
    return () => controller.abort()
  }, [playbackId, startAt, endAt, key, needsOffset])

  return {
    start: needsOffset && result?.key === key ? result.start : 0,
    ready: !needsOffset || (result?.key === key && !result.failed),
    failed: needsOffset && result?.key === key && result.failed,
    retry: () => setAttempt((value) => value + 1)
  }
}

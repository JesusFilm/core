import { useState } from 'react'

export function useSliderCancellation(onCancel: () => void): {
  gestureGeneration: number
  handleGestureCancel: () => void
} {
  const [gestureGeneration, setGestureGeneration] = useState(0)

  function handleGestureCancel(): void {
    onCancel()
    setGestureGeneration((generation) => generation + 1)
  }

  return { gestureGeneration, handleGestureCancel }
}

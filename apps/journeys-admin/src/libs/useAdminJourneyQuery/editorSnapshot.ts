import { useSyncExternalStore } from 'react'

import { getEditorDocuments } from '../../components/Editor/utils/getEditorDocuments'

let generation = 0
const listeners = new Set<() => void>()

/** Blur under capture suppression, so abandoning a draft never invokes blur-save. */
export function cancelEditorDrafts(): void {
  for (const editorDocument of getEditorDocuments()) {
    const suppress = (event: Event): void => event.stopImmediatePropagation()
    editorDocument.addEventListener('blur', suppress, true)
    editorDocument.addEventListener('focusout', suppress, true)
    const input = editorDocument.activeElement
    if (input && 'blur' in input && typeof input.blur === 'function')
      input.blur()
    editorDocument.removeEventListener('blur', suppress, true)
    editorDocument.removeEventListener('focusout', suppress, true)
  }
  generation++
  listeners.forEach((listener) => listener())
}

export function useEditorSnapshotGeneration(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => generation,
    () => 0
  )
}

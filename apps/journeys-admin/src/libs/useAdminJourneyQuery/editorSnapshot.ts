import { useSyncExternalStore } from 'react'

import { getEditorDocuments } from '../../components/Editor/utils/getEditorDocuments'

let generation = 0
const listeners = new Set<() => void>()

export function hasUnsavedEditorDraft(): boolean {
  return getEditorDocuments().some(
    (editorDocument) =>
      editorDocument.querySelector('[data-editor-dirty="true"]') != null
  )
}

/** Blur under capture suppression, so abandoning a draft never invokes blur-save. */
export function cancelEditorDrafts(): void {
  const editorDocuments = getEditorDocuments()
  const suppress = (event: Event): void => event.stopImmediatePropagation()
  for (const editorDocument of editorDocuments) {
    editorDocument.addEventListener('blur', suppress, true)
    editorDocument.addEventListener('focusout', suppress, true)
  }
  try {
    // A frame losing focus can blur its input, so protect every document first.
    for (const editorDocument of [...editorDocuments].reverse()) {
      const input = editorDocument.activeElement
      if (input && 'blur' in input && typeof input.blur === 'function')
        input.blur()
    }
  } finally {
    for (const editorDocument of editorDocuments) {
      editorDocument.removeEventListener('blur', suppress, true)
      editorDocument.removeEventListener('focusout', suppress, true)
    }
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

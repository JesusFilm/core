/** Canvas inputs and hotkeys live in same-origin frame portals. */
export function getEditorDocuments(): Document[] {
  return [
    document,
    ...Array.from(document.querySelectorAll('iframe')).flatMap((frame) =>
      frame.contentDocument != null ? [frame.contentDocument] : []
    )
  ]
}

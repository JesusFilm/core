function isEditable(element: Element | null | undefined): boolean {
  if (element == null) return false
  const tagName = element.tagName.toLowerCase()
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select')
    return true
  const contentEditable = element.getAttribute('contenteditable')
  return contentEditable != null && contentEditable !== 'false'
}

/**
 * True while a text field has focus in the page or in the card iframe the
 * gesture started in. A focused field is what keeps the on-screen keyboard
 * up, so it stands in for "the keyboard is open".
 */
export function isKeyboardOpen(target: EventTarget | null): boolean {
  const targetDocument = (target as Partial<Node> | null)?.ownerDocument
  return (
    isEditable(document.activeElement) ||
    (targetDocument != null &&
      targetDocument !== document &&
      isEditable(targetDocument.activeElement))
  )
}

import Box from '@mui/material/Box'
import {
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react'

// A blur is followed straight away by a focus when the user moves from one
// field to the next: wait this long before treating the keyboard as closed.
export const CLASSIC_KEYBOARD_BLUR_DELAY = 50
// How often an open keyboard's field is checked to still be there
export const CLASSIC_KEYBOARD_CHECK_INTERVAL = 200
// The visible area must lose at least this much height to count as the
// keyboard having come up, and be back within it to count as gone
const KEYBOARD_MIN_HEIGHT = 120

const NON_TEXT_INPUT_TYPES = [
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
]

interface ClassicKeyboardContext {
  /** true while a field that brings up the on-screen keyboard has focus */
  keyboardOpen: boolean
}

const Context = createContext<ClassicKeyboardContext>({ keyboardOpen: false })

export function useClassicKeyboard(): ClassicKeyboardContext {
  return useContext(Context)
}

// The card's fields live in an iframe, whose elements belong to another
// window: check by tag name, because instanceof fails across windows.
function opensKeyboard(target: EventTarget): boolean {
  const element = target as Partial<HTMLInputElement>
  if (element.tagName === 'TEXTAREA') return true
  if (element.tagName === 'INPUT')
    return !NON_TEXT_INPUT_TYPES.includes(element.type ?? 'text')
  return element.isContentEditable === true
}

interface ClassicKeyboardProviderProps {
  children: ReactNode
}

/**
 * Tracks whether the on-screen keyboard is open, by watching focus move in
 * and out of text fields anywhere below it. React focus events bubble out of
 * the card's iframe portal, so one pair of handlers covers the whole editor.
 *
 * Two endings come without a blur event, and are watched for separately:
 * - the field is removed while focused (its block stops being edited)
 * - the keyboard is put away with the field still focused (the hide key, or
 *   Android's back button). The visible area grows back to full height; the
 *   field is then blurred, so tapping it again brings everything back.
 */
export function ClassicKeyboardProvider({
  children
}: ClassicKeyboardProviderProps): ReactElement {
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const fieldRef = useRef<HTMLElement>(undefined)

  useEffect(() => () => clearTimeout(blurTimer.current), [])

  useEffect(() => {
    if (!keyboardOpen) return

    const interval = setInterval(() => {
      const field = fieldRef.current
      if (
        field != null &&
        field.isConnected &&
        field.ownerDocument.activeElement === field
      )
        return
      setKeyboardOpen(false)
    }, CLASSIC_KEYBOARD_CHECK_INTERVAL)

    const viewport = window.visualViewport
    const fullHeight = viewport?.height ?? 0
    let keyboardSeen = false
    function handleResize(): void {
      const height = viewport?.height ?? 0
      if (height <= fullHeight - KEYBOARD_MIN_HEIGHT) {
        keyboardSeen = true
        return
      }
      if (keyboardSeen) fieldRef.current?.blur()
    }
    viewport?.addEventListener('resize', handleResize)

    return () => {
      clearInterval(interval)
      viewport?.removeEventListener('resize', handleResize)
    }
  }, [keyboardOpen])

  function handleFocus(event: FocusEvent<HTMLElement>): void {
    if (!opensKeyboard(event.target)) return
    clearTimeout(blurTimer.current)
    fieldRef.current = event.target
    setKeyboardOpen(true)
  }

  function handleBlur(event: FocusEvent<HTMLElement>): void {
    if (!opensKeyboard(event.target)) return
    clearTimeout(blurTimer.current)
    blurTimer.current = setTimeout(
      () => setKeyboardOpen(false),
      CLASSIC_KEYBOARD_BLUR_DELAY
    )
  }

  return (
    <Context.Provider value={{ keyboardOpen }}>
      <Box
        onFocus={handleFocus}
        onBlur={handleBlur}
        sx={{ display: 'contents' }}
      >
        {children}
      </Box>
    </Context.Provider>
  )
}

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
 */
export function ClassicKeyboardProvider({
  children
}: ClassicKeyboardProviderProps): ReactElement {
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(blurTimer.current), [])

  function handleFocus(event: FocusEvent<HTMLElement>): void {
    if (!opensKeyboard(event.target)) return
    clearTimeout(blurTimer.current)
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

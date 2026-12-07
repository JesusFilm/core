import Box from '@mui/material/Box'
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react'

interface EditorViewportBounds {
  top: number
  height: number
}
const EditorViewportContext = createContext<EditorViewportBounds | undefined>(
  undefined
)
export const useEditorViewport = (): EditorViewportBounds | undefined =>
  useContext(EditorViewportContext)

interface EditorViewportProps {
  children: ReactNode
}

/** Shares the map's viewport coordinates with portalled media drawers. */
export function EditorViewport({
  children
}: EditorViewportProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = useState<EditorViewportBounds>()
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    function handleResize(): void {
      const rect = element?.getBoundingClientRect()
      if (!rect || rect.height <= 0) return
      setBounds((current) =>
        current?.top === rect.top && current.height === rect.height
          ? current
          : { top: rect.top, height: rect.height }
      )
    }
    handleResize()
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleResize)
        : undefined
    observer?.observe(element)
    window.addEventListener('resize', handleResize)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', handleResize)
    }
  }, [])
  return (
    <Box ref={containerRef} sx={{ flex: 1, minHeight: 0, width: '100%' }}>
      <EditorViewportContext.Provider value={bounds}>
        {children}
      </EditorViewportContext.Provider>
    </Box>
  )
}

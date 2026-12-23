import createCache from '@emotion/cache'
import { CacheProvider } from '@emotion/react'
import { styled } from '@mui/material/styles'
import isFunction from 'lodash/isFunction'
import {
  ComponentProps,
  ReactElement,
  ReactNode,
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef
} from 'react'
import { createPortal } from 'react-dom'
import { prefixer } from 'stylis'
import rtlPlugin from 'stylis-plugin-rtl'

import { FONT_FAMILIES } from '@core/shared/ui/fontFamilies'
import { FontFamilies } from '@core/shared/ui/themes'

interface ContentProps {
  children: ReactNode
  document: Document
  fontFamilies?: FontFamilies
}

function Content({
  children,
  document,
  fontFamilies
}: ContentProps): ReactElement {
  const cache = useMemo(() => {
    document.head.innerHTML = window.document.head.innerHTML
    return createCache({
      key: 'iframe',
      container: document.head,
      prepend: true,
      stylisPlugins: document.dir === 'rtl' ? [prefixer, rtlPlugin] : []
    })
  }, [document])

  useEffect(() => {
    const defaultFonts = ['Montserrat', 'Open Sans', 'El Messiri']
    const themeFonts = Object.values(fontFamilies ?? {}).filter((font) =>
      FONT_FAMILIES.includes(font)
    )
    const fonts = [...new Set([...defaultFonts, ...themeFonts])].sort()
    const url = new URL('https://fonts.googleapis.com/css2')
    for (const font of fonts) {
      url.searchParams.append('family', `${font}:wght@400;500;600;700;800`)
    }
    url.searchParams.set('display', 'swap')

    const stylesheet = document.createElement('link')
    stylesheet.rel = 'stylesheet'
    stylesheet.href = url.href
    document.head.appendChild(stylesheet)
    return () => stylesheet.remove()
  }, [document, fontFamilies])

  useEffect(() => {
    document.body.style.backgroundColor = 'transparent'
    document.body.style.height = '100%'
    document.body.style.overflow = 'hidden'
    document.documentElement.style.height = '100%'
  }, [document])

  return <CacheProvider value={cache}>{children}</CacheProvider>
}

const StyledFrame = styled('iframe')(() => ({
  border: 0
}))

interface FrameProps
  extends Omit<ComponentProps<typeof StyledFrame>, 'children'> {
  children: ((props: { document: Document }) => ReactNode) | ReactNode
  fontFamilies?: FontFamilies
}

export const FramePortal = memo(
  forwardRef<HTMLIFrameElement, FrameProps>(function FramePortal(
    { children, dir, fontFamilies, ...rest },
    ref
  ): ReactElement {
    const frameRef = useRef<HTMLIFrameElement>(null)
    useImperativeHandle(ref, () => frameRef.current as HTMLIFrameElement, [])
    // If we portal content into the iframe before the load event then that
    // content is dropped in firefox.
    const [iframeLoaded, dispatch] = useReducer(() => true, false)
    const document = frameRef.current?.contentDocument
    if (document != null) {
      document.dir = dir ?? ''
    }

    useEffect(() => {
      // When we hydrate the iframe then the load event is already dispatched
      // once the iframe markup is parsed (maybe later but the important part is
      // that it happens before React can attach event listeners).
      // We need to check the readyState of the document once the iframe is
      // mounted and "replay" the missed load event.
      // See https://github.com/facebook/react/pull/13862 for ongoing effort in
      // React (though not with iframes in mind).
      if (
        frameRef?.current?.contentDocument != null &&
        frameRef.current.contentDocument.readyState === 'complete' &&
        !iframeLoaded
      ) {
        dispatch()
      }
    }, [iframeLoaded])

    return (
      <>
        <StyledFrame onLoad={dispatch} ref={frameRef} {...rest} />
        {iframeLoaded &&
          document != null &&
          createPortal(
            <Content document={document} fontFamilies={fontFamilies}>
              {isFunction(children) ? children({ document }) : children}
            </Content>,
            document.body
          )}
      </>
    )
  })
)

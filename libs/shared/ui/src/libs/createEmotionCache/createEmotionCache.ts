import { EmotionCache } from '@emotion/cache'
import { createEmotionCache as createEmotionCacheNext } from '@mui/material-nextjs/v15-pagesRouter'
import { prefixer } from 'stylis'
import rtlPlugin from 'stylis-plugin-rtl'

interface EmotionCacheProps {
  rtl?: boolean
  prepend?: boolean
}
export function createEmotionCache({
  rtl,
  prepend = false
}: EmotionCacheProps): EmotionCache {
  return createEmotionCacheNext({
    key: 'css',
    prepend,
    stylisPlugins: rtl === true ? [prefixer, rtlPlugin] : []
  })
}

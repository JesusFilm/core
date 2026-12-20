import Head from 'next/head'
import { type ReactElement, useEffect, useState } from 'react'

import { isIOSTouchScreen } from '@core/shared/ui/deviceUtils'

/**
 * iOS zooms the whole page in when a text field with text under 16px takes
 * focus. The card's text fields keep the size of the text they edit, which is
 * often smaller, so on iOS the page is told not to zoom past its normal
 * size. Pinching to zoom still works there: iOS only applies the limit to its
 * own zooming. Other browsers do not zoom on focus and are left alone.
 *
 * The device is only known once mounted, which also puts this tag after the
 * app's own viewport tag, so this one is the one that counts.
 */
export function ClassicViewport(): ReactElement {
  const [iOS, setIOS] = useState(false)

  useEffect(() => {
    setIOS(isIOSTouchScreen())
  }, [])

  if (!iOS) return <></>

  return (
    <Head>
      <meta
        name="viewport"
        content="minimum-scale=1, maximum-scale=1, initial-scale=1, width=device-width"
      />
    </Head>
  )
}

import {
  DocumentHeadTags,
  type DocumentHeadTagsProps,
  documentGetInitialProps
} from '@mui/material-nextjs/v15-pagesRouter'
import Document, { Head, Html, Main, NextScript } from 'next/document'
import { ReactElement } from 'react'

import { createEmotionCache } from '@core/shared/ui/createEmotionCache'

export default class MyDocument extends Document<DocumentHeadTagsProps> {
  render(): ReactElement {
    return (
      <Html>
        <Head>
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link rel="preconnect" href="https://fonts.gstatic.com" />
          <link
            href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;800&family=Open+Sans&display=swap"
            rel="stylesheet"
          />
          <link
            rel="icon"
            href="/journeys/assets/favicon-32.png"
            sizes="32x32"
          />
          <link
            rel="icon"
            href="/journeys/assets/favicon-180.png"
            sizes="192x192"
          />
          <link
            rel="apple-touch-icon"
            href="/journeys/assets/favicon-180.png"
          />
          <meta
            name="msapplication-TileImage"
            content="/journeys/assets/favicon-180.png"
          />
          {/* Inject MUI styles first to match with the prepend: true configuration. */}
          <DocumentHeadTags {...this.props} />
        </Head>
        <body style={{ margin: 0 }}>
          <Main />
          <NextScript />
        </body>
      </Html>
    )
  }
}

// `getInitialProps` belongs to `_document` (instead of `_app`),
// it's compatible with static-site generation (SSG).
MyDocument.getInitialProps = async (ctx) => {
  return await documentGetInitialProps(ctx, {
    emotionCache: createEmotionCache({})
  })
}

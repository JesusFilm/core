import CssBaseline from '@mui/material/CssBaseline'
import {
  ThemeProvider as MuiThemeProvider,
  useColorScheme
} from '@mui/material/styles'
import { SnackbarProvider } from 'notistack'
import { ReactElement } from 'react'
import type {
  DecoratorFunction as Decorator,
  StoryContext
} from 'storybook/internal/csf'

import { sharedUiConfig } from '@core/shared/ui/sharedUiConfig'

import { theme } from '../../theme'

// Stories skip src/app/layout.tsx, so load the theme's font here too.
import '@fontsource-variable/inter'

function StorySlot({
  storyComponent,
  storyContext
}: {
  storyComponent: ReactElement
  storyContext: StoryContext
}): ReactElement {
  const { setMode } = useColorScheme()
  setMode(storyContext.globals.theme ?? storyContext.parameters.theme)

  return <>{storyComponent}</>
}

export const videosAdminConfig = {
  ...sharedUiConfig,
  decorators: [
    (Story: Parameters<Decorator>[0], context: StoryContext) => {
      return (
        <SnackbarProvider>
          <MuiThemeProvider theme={theme}>
            <CssBaseline enableColorScheme />
            <StorySlot storyComponent={<Story />} storyContext={context} />
          </MuiThemeProvider>
        </SnackbarProvider>
      )
    }
  ],
  parameters: {
    ...sharedUiConfig.parameters,
    theme: 'dark'
  }
}

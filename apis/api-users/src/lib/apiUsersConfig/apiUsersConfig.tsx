import { SnackbarProvider } from 'notistack'
import type { DecoratorFunction as Decorator } from 'storybook/internal/csf'

import { sharedUiConfig } from '@core/shared/ui/sharedUiConfig'
import { ThemeProvider } from '@core/shared/ui/ThemeProvider'
import { ThemeMode, ThemeName } from '@core/shared/ui/themes'

export const apiUsersConfig = {
  ...sharedUiConfig,
  decorators: [
    (Story: Parameters<Decorator>[0]) => (
      <SnackbarProvider>
        <ThemeProvider themeName={ThemeName.base} themeMode={ThemeMode.light}>
          <Story />
        </ThemeProvider>
      </SnackbarProvider>
    )
  ],
  parameters: {
    ...sharedUiConfig.parameters,
    layout: 'fullscreen'
  }
}

export const simpleComponentConfig = {
  ...apiUsersConfig,
  parameters: {
    ...apiUsersConfig.parameters,
    chromatic: {
      ...apiUsersConfig.parameters.chromatic,
      viewports: [600]
    }
  }
}

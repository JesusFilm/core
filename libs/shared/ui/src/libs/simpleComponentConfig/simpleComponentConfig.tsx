import { sharedUiConfig } from '../sharedUiConfig'

export const simpleComponentConfig = {
  ...sharedUiConfig,
  parameters: {
    ...sharedUiConfig.parameters,
    chromatic: {
      ...sharedUiConfig.parameters?.chromatic,
      viewports: [600]
    }
  }
}

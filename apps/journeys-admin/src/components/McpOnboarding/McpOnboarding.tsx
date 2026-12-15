import {
  type ReactElement,
  type ReactNode,
  createContext,
  useContext
} from 'react'

export interface McpOnboardingConfig {
  issuer: string | null
  publicUrl: string | null
}
const McpOnboardingContext = createContext<McpOnboardingConfig>({
  issuer: null,
  publicUrl: null
})
interface McpOnboardingProviderProps {
  value?: McpOnboardingConfig
  children: ReactNode
}

export function McpOnboardingProvider({
  value,
  children
}: McpOnboardingProviderProps): ReactElement {
  return (
    <McpOnboardingContext.Provider
      value={value ?? { issuer: null, publicUrl: null }}
    >
      {children}
    </McpOnboardingContext.Provider>
  )
}
export const useMcpOnboarding = (): McpOnboardingConfig =>
  useContext(McpOnboardingContext)

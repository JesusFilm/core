import { ReactElement, ReactNode } from 'react'

import { TeamProvider as SharedTeamProvider } from '@core/journeys/ui/TeamProvider'

import { useAuth } from '../../libs/auth/authContext'

interface TeamProviderProps {
  children: ReactNode
}

export function TeamProvider({ children }: TeamProviderProps): ReactElement {
  const { user } = useAuth()

  return <SharedTeamProvider skip={user == null}>{children}</SharedTeamProvider>
}

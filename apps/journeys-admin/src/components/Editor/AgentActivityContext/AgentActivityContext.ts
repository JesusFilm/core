import { createContext, useContext } from 'react'

export const AgentActivityContext = createContext(false)

export const useAgentActivity = (): boolean => useContext(AgentActivityContext)

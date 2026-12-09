import { gatewaySource } from './gatewaySource'
import { stubOfferedSet } from './offered'
import { createAgentsService } from './service'

export const agents = createAgentsService(gatewaySource, stubOfferedSet)

export { AgentsError } from './service'
export type { Language, SearchResponse, SearchResult, Video } from './service'

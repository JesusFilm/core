import { gatewaySource } from './gatewaySource'
import { createAgentsService } from './service'

export const agents = createAgentsService(gatewaySource)

export { AgentsError } from './service'
export type { Language, Media, SearchResponse, SearchResult } from './service'
